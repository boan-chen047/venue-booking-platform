// POST /api/webhooks/ecpay：綠界的付款結果通知（ReturnURL，伺服器對伺服器）。04 API 表、循序圖 2。
// 「已付款」只認這裡（和主動查詢）的結果。處理順序：
//   1 原樣存下這筆通知（對帳、除錯用）
//   2 檢查碼不對 → 可能是假的通知，不處理
//   3 付款成功 → mark_paid：同一個交易裡改成已付款、產生收據
//   4 都寫入成功才回綠界「1|OK」；綠界沒收到會隔 5～15 分鐘重送，重送時 mark_paid 看到已付款就直接回成功
import type { EcpayParams } from '~~/server/utils/ecpay'

function reply(event: Parameters<typeof setResponseHeader>[0], text: string) {
  // 綠界規定回純文字
  setResponseHeader(event, 'content-type', 'text/plain; charset=utf-8')
  return text
}

export default defineEventHandler(async (event) => {
  // 綠界用表單格式（application/x-www-form-urlencoded）送來，readBody 會轉成物件
  const body = ((await readBody<EcpayParams>(event)) ?? {}) as EcpayParams
  const config = ecpayConfig()
  const db = useDb()
  const tradeNo = typeof body.MerchantTradeNo === 'string' ? body.MerchantTradeNo.slice(0, 50) : ''
  const valid = verifyCheckMac(body, config.hashKey, config.hashIv)

  // 1 原樣存下（不設外鍵，假的通知帶不存在的訂單編號也存得進去）
  const { data: saved, error: saveError } = await db.from('payment_notifications')
    .insert({ merchant_trade_no: tradeNo || '(空)', payload: body, is_valid: valid, invalid_reason: valid ? null : 'bad_checksum' })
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
