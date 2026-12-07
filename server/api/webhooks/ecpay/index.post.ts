// POST /api/webhooks/ecpay：綠界的付款結果通知（ReturnURL，伺服器對伺服器）。04 API 表、循序圖 2。
// 「已付款」只認這裡（和主動查詢）的結果。處理順序：
//   0 超過 16 KB 的直接拒絕、不存
//   1 存下這筆通知（對帳、除錯用）：檢查碼正確的完整存；不對的只存前 2 KB
//   2 檢查碼不對 → 可能是假的通知，不處理
//   3 處理通知（processNotification，跟排程重播同一套）：付款成功 → mark_paid 在同一個交易裡入帳、產生收據；
//     金額不符、重複付款也在那個交易裡記到付款上（12/07 ACID 檢查 F1、F3）。處理完才在通知上填 processed_at
//   4 處理完才回綠界「1|OK」；綠界沒收到會隔 5～15 分鐘重送，重送時 mark_paid 看到已付款就直接回成功。
//     綠界重送有次數上限，所以中途失敗、沒填 processed_at 的通知，每 5 分鐘的付款排程會重播（F9）
//
// 0 和 1 是審查報告 H3（11/26）：這個網址不用登入，誰都能打。原本收到什麼都整份存，
// 有人連打一百多次 4.5 MB（Vercel 的上限）就能塞滿 Supabase 免費方案的 500 MB，整個網站不能寫入。
// 綠界真的通知大約 1 KB，16 KB 綽綽有餘；假通知只是留著追查，前 2 KB 就看得出是誰、送了什麼。
import type { EcpayParams } from '~~/server/utils/ecpay'

/** 一則通知最大可以多大（bytes）。綠界的通知約 1 KB */
const MAX_BODY_BYTES = 16 * 1024
/** 檢查碼不對的通知，最多存多少（bytes） */
const MAX_INVALID_BYTES = 2 * 1024

function reply(event: Parameters<typeof setResponseHeader>[0], text: string) {
  // 綠界規定回純文字
  setResponseHeader(event, 'content-type', 'text/plain; charset=utf-8')
  return text
}

function tooLarge(event: Parameters<typeof setResponseHeader>[0]) {
  setResponseStatus(event, 413)
  return reply(event, '0|Payload Too Large')
}

export default defineEventHandler(async (event) => {
  // 0 先看標頭宣告的大小，太大就不用讀；沒宣告（分段傳送）的，讀完再量一次
  if (Number(getRequestHeader(event, 'content-length') ?? 0) > MAX_BODY_BYTES) return tooLarge(event)
  const raw = (await readRawBody(event, 'utf8')) ?? ''
  const rawBytes = Buffer.byteLength(raw)
  if (rawBytes > MAX_BODY_BYTES) return tooLarge(event)

  // 綠界用表單格式（application/x-www-form-urlencoded）送來
  const body = Object.fromEntries(new URLSearchParams(raw)) as EcpayParams
  const config = ecpayConfig()
  const db = useDb()
  const tradeNo = typeof body.MerchantTradeNo === 'string' ? body.MerchantTradeNo.slice(0, 50) : ''
  const valid = verifyCheckMac(body, config.hashKey, config.hashIv)

  // 1 存下來（不設外鍵，假的通知帶不存在的訂單編號也存得進去）
  //   檢查碼不對、又超過 2 KB 的，只存原始內容的前 2 KB，並標 truncated
  const payload = valid || rawBytes <= MAX_INVALID_BYTES
    ? body
    : { truncated: true, raw_prefix: Buffer.from(raw, 'utf8').subarray(0, MAX_INVALID_BYTES).toString('utf8').replace(/�$/, '') }
  const { data: saved, error: saveError } = await db.from('payment_notifications')
    .insert({ merchant_trade_no: tradeNo || '(空)', payload, is_valid: valid, invalid_reason: valid ? null : 'bad_checksum' })
    .select('id').single()
  if (saveError) dbError('webhook.save', saveError)

  // 2 檢查碼不對：不回 1|OK
  if (!valid) return reply(event, '0|CheckMacValue Error')

  // 3 入帳或記為失敗；模擬付款不入帳
  const outcome = await processNotification(saved.id, body)
  if (outcome !== 'simulated' && !isSettled(outcome)) {
    console.error(`[ecpay] 通知沒有入帳：${tradeNo} → ${outcome}`)
    return reply(event, `0|${outcome}`)
  }
  // 4
  return reply(event, '1|OK')
})
