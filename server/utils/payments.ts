// 把綠界的付款結果寫進資料庫。伺服器通知、主動查詢都走這裡，所以入帳的規則只有一份。
import type { EcpayResult } from './ecpay'

/** mark_paid 的結果（supabase/migrations 006）加上 failed：綠界說這筆付款失敗 */
export type SettleOutcome = 'paid' | 'already_paid' | 'refund_pending' | 'amount_mismatch' | 'duplicate' | 'not_found' | 'failed'

export async function settlePayment(result: EcpayResult): Promise<{ outcome: SettleOutcome, bookingId: number | null }> {
  const db = useDb()

  if (!result.paid) {
    const { error } = await db.rpc('mark_payment_failed', { p_trade_no: result.tradeNo, p_ecpay_trade_no: result.ecpayTradeNo ?? '' })
    if (error) dbError('mark_payment_failed', error)
    return { outcome: 'failed', bookingId: null }
  }

  const { data, error } = await db.rpc('mark_paid', {
    p_trade_no: result.tradeNo,
    p_amount: Number.isInteger(result.amount) ? result.amount : -1, // 金額不是整數就一定對不上
    p_ecpay_trade_no: result.ecpayTradeNo ?? '',
    p_payment_type: result.paymentType ?? '',
    // 實際付款時間：期限內就付清、最後變成待退款的，資料庫用它決定要不要扣回未付款次數（migration 015）
    p_paid_at: result.paidAt ?? undefined,
  })
  if (error) dbError('mark_paid', error)
  const r = data as { result: SettleOutcome, booking_id?: number }
  return { outcome: r.result, bookingId: r.booking_id ?? null }
}

/** 這幾種結果代表「我們已經處理好了」，可以回綠界 1|OK；其他的要讓綠界知道沒成功 */
export function isSettled(outcome: SettleOutcome): boolean {
  return outcome === 'paid' || outcome === 'already_paid' || outcome === 'refund_pending' || outcome === 'failed'
}
