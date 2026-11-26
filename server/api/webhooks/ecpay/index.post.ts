// POST /api/webhooks/ecpay：綠界的付款結果通知（ReturnURL，伺服器對伺服器）。04 API 表、循序圖 2。
// 「已付款」只認這裡（和主動查詢）的結果。處理順序：
//   0 超過 16 KB 的直接拒絕、不存
//   1 存下這筆通知（對帳、除錯用）：檢查碼正確的完整存；不對的只存前 2 KB
//   2 檢查碼不對 → 可能是假的通知，不處理
//   3 付款成功 → mark_paid：同一個交易裡改成已付款、產生收據
//   4 都寫入成功才回綠界「1|OK」；綠界沒收到會隔 5～15 分鐘重送，重送時 mark_paid 看到已付款就直接回成功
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

  const result = parseNotification(body)

  // 綠界後台按「模擬付款」送來的：只是測試通知收不收得到，沒有人真的付錢，不能入帳
  if (result.simulated) return reply(event, '1|OK')

  // 3 入帳或記為失敗
  const { outcome } = await settlePayment(result)

  if (outcome === 'amount_mismatch') {
    // 檢查碼正確但金額跟資料庫不符：記為異常，後台付款記錄會標紅（C1）
    const { error } = await db.from('payment_notifications').update({ is_valid: false, invalid_reason: 'amount_mismatch' }).eq('id', saved.id)
    if (error) dbError('webhook.flag', error)
  }
  if (!isSettled(outcome)) {
    console.error(`[ecpay] 通知沒有入帳：${tradeNo} → ${outcome}`)
    return reply(event, `0|${outcome}`)
  }
  // 4
  return reply(event, '1|OK')
})
