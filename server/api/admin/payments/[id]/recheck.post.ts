// POST /api/admin/payments/{id}/recheck：後台付款記錄的「重新查詢」（12/07 Codex 第 3 輪：需人工對帳、付款確認逾時的付款要有接手的地方）。
// 用這筆付款的訂單編號向綠界再查一次，跟排程同一套處理：
//   已付款   → 照付款成功處理（預約成立、晚到的改待退款、重複付款、金額不符都照 mark_paid 的規則）
//   沒付款、不認得的代碼、綠界沒回應 → 不改任何資料，回傳查到的結果，管理者再到綠界後台核對
// 只能查還沒成功的付款（待付款、付款失敗）；已付款、已退款的回 409 INVALID_STATE。
// 回傳 { result }：paid、refund_pending、duplicate_paid、already_paid、amount_mismatch（入帳結果）或 unpaid、unknown、no_response
import type { SettleOutcome } from '../../../../utils/payments'

type RecheckResult = SettleOutcome | 'unpaid' | 'unknown' | 'no_response'

export default defineEventHandler(async (event): Promise<{ result: RecheckResult }> => {
  await requireAdmin(event)
  const id = idParam(event)
  const { data: p, error } = await useDb().from('payments').select('id, merchant_trade_no, amount, status').eq('id', id).maybeSingle()
  if (error) dbError('admin.payment.recheck', error)
  if (!p) adminFail('NOT_FOUND')
  if (p.status !== 'pending' && p.status !== 'failed') adminFail('INVALID_STATE')

  const q = await queryEcpay(ecpayConfig(), p)
  if (!q) return { result: 'no_response' }
  if (q.status !== 'paid') return { result: q.status }
  const { outcome } = await settlePayment(q.result)
  return { result: outcome }
})
