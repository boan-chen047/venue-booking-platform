// 把綠界的付款結果寫進資料庫。伺服器通知、通知重播、主動查詢都走這裡，所以入帳的規則只有一份。
import type { EcpayParams, EcpayResult } from './ecpay'

/**
 * 入帳的結果（mark_paid，migration 021），加上：
 *   failed       綠界說付款失敗（mark_payment_failed）
 *   awaiting     綠界說付款結果待確認（RtnCode 10300066）：什麼都不改，付款維持待付款、之後照常查（F2）
 *   retry_later  要重寫的時段被「剛剛才過期」的待付款占著，重試 3 次還是一樣：這次先不處理，
 *                綠界會重送通知、排程也會再查（F5：不能因為一時鎖不到就判退款）
 */
export type SettleOutcome =
  | 'paid' | 'already_paid' | 'refund_pending' | 'duplicate_paid' | 'amount_mismatch' | 'not_found'
  | 'failed' | 'awaiting' | 'retry_later'

/** RETRY_SLOT 最多重試幾次、每次間隔多久 */
const SLOT_RETRIES = 3
const SLOT_RETRY_MS = 300

export async function settlePayment(result: EcpayResult): Promise<{ outcome: SettleOutcome, bookingId: number | null }> {
  const db = useDb()

  if (result.awaiting) return { outcome: 'awaiting', bookingId: null }
  if (!result.paid) {
    const { error } = await db.rpc('mark_payment_failed', { p_trade_no: result.tradeNo, p_ecpay_trade_no: result.ecpayTradeNo ?? '' })
    if (error) dbError('mark_payment_failed', error)
    return { outcome: 'failed', bookingId: null }
  }

  for (let attempt = 1; ; attempt++) {
    const { data, error } = await db.rpc('mark_paid', {
      p_trade_no: result.tradeNo,
      p_amount: Number.isInteger(result.amount) ? result.amount : -1, // 金額不是整數就一定對不上
      p_ecpay_trade_no: result.ecpayTradeNo ?? '',
      p_payment_type: result.paymentType ?? '',
      // 綠界記錄的實際付款時間：期限內就付清、最後變成待退款的，資料庫用它決定要不要扣回未付款次數（migration 015）
      p_paid_at: result.paidAt ?? undefined,
    })
    if (error?.message === 'RETRY_SLOT') {
      if (attempt >= SLOT_RETRIES) return { outcome: 'retry_later', bookingId: null }
      await new Promise(resolve => setTimeout(resolve, SLOT_RETRY_MS * attempt))
      continue
    }
    if (error) dbError('mark_paid', error)
    const r = data as { result: SettleOutcome, booking_id?: number }
    // 21:00 之後才付款成功的隔天場次，立刻提醒（E2 規則 4）。already_paid 也要：上次入帳後就中斷、還沒提醒到的，綠界重送時補上；
    // 提醒過的不會再推，推不出去也不影響入帳
    if ((r.result === 'paid' || r.result === 'already_paid') && r.booking_id) await sendInstantReminder(r.booking_id)
    return { outcome: r.result, bookingId: r.booking_id ?? null }
  }
}

/**
 * 這幾種結果代表「我們已經處理好、記下來了」，可以回綠界 1|OK、通知標成已處理。
 * 金額不符、重複付款也算：資料庫已經在同一個交易裡記到付款上（F1、F3），不用綠界再送。
 * not_found（沒有這筆訂單）、retry_later 不算：讓綠界重送、排程重播
 */
export function isSettled(outcome: SettleOutcome): boolean {
  return outcome !== 'not_found' && outcome !== 'retry_later'
}

/**
 * 處理一則檢查碼正確的綠界通知（ReturnURL）。即時收到的（webhook）和排程重播的（中途失敗、沒標已處理的）都走這裡，
 * 規則只有一份（F9，Codex 第 2 輪：重播不能跳過「模擬付款」的檢查）：
 *   綠界後台「模擬付款」送來的：只是測試通知收不收得到，沒有人付錢，不入帳
 *   其他照 settlePayment 入帳或記為失敗
 * 處理完（isSettled）才在通知上填 processed_at；金額不符照舊把通知標成無效（後台、C1 情境看得到原始通知）。
 * 回傳 settlePayment 的結果，模擬付款回 'simulated'。
 */
export async function processNotification(notificationId: number, body: EcpayParams): Promise<SettleOutcome | 'simulated'> {
  const result = parseNotification(body)
  const outcome = result.simulated ? 'simulated' : (await settlePayment(result)).outcome
  if (outcome !== 'simulated' && !isSettled(outcome)) return outcome

  const { error } = await useDb().from('payment_notifications')
    .update({
      processed_at: new Date().toISOString(),
      result: outcome,
      ...(outcome === 'amount_mismatch' ? { is_valid: false, invalid_reason: 'amount_mismatch' } : {}),
    })
    .eq('id', notificationId)
  if (error) dbError('webhook.processed', error)
  return outcome
}
