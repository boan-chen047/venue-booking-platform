// GET /api/payments/{id}：一筆收了要退的款項（重複付款、金額不符經管理者核實）的明細，退款頁用（12/07 ACID 檢查 F3）。
// 只能看自己的，而且只有這兩種款項有這一頁；其他付款、別人的付款都跟不存在的一樣回 404。
import type { ExtraPaymentDetail, RefundInfo } from '#shared/types/booking'
import type { RefundStatus } from '#shared/types/status'

export default defineEventHandler(async (event): Promise<ExtraPaymentDetail> => {
  const user = await requireMember(event)
  const id = Number(getRouterParam(event, 'id'))
  const notFound = () => createError({ statusCode: 404, statusMessage: 'NOT_FOUND', data: { code: 'NOT_FOUND' } })
  if (!Number.isInteger(id) || id <= 0) throw notFound()

  const { data: p, error } = await useDb().from('payments')
    .select('id, booking_id, amount, received_amount, extra_reason, paid_at, receipt_no, booking:bookings!inner(user_id, date, start_hour, hours, venue:venues(id, name, type)), refunds(id, status, amount, bank_code, account_masked, refund_receipt_no, succeeded_at, failure_reason, reason, receipt_customer_name, created_at, confirming_since)')
    .eq('id', id).maybeSingle()
  if (error) dbError('payment.get', error)
  if (!p || p.booking.user_id !== user.id || !p.extra_reason || !p.booking.venue) throw notFound()

  // 最新的一筆退款（退款失敗後修改帳戶、自動重轉都會再新增一筆，編號最大的就是最新的）
  const latest = p.refunds.reduce<(typeof p.refunds)[number] | null>((x, y) => (!x || y.id > x.id ? y : x), null)
  let refundInfo: RefundInfo | null = null
  if (latest) {
    const { data: bank, error: bankError } = await useDb().from('banks').select('name').eq('code', latest.bank_code).maybeSingle()
    if (bankError) dbError('payment.get.bank', bankError)
    refundInfo = {
      status: latest.status as RefundStatus,
      amount: latest.amount,
      bank_code: latest.bank_code,
      bank_name: bank?.name ?? latest.bank_code,
      account_masked: latest.account_masked,
      receipt_no: latest.refund_receipt_no,
      succeeded_at: latest.succeeded_at ? new Date(latest.succeeded_at).toISOString() : null,
      failure_reason: latest.failure_reason,
      reason: latest.reason as RefundInfo['reason'],
      customer_name: latest.receipt_customer_name ?? '',
      created_at: new Date(latest.created_at).toISOString(),
      auto_check_stopped: autoCheckStopped(latest),
    }
  }

  return {
    payment_id: p.id,
    booking_id: p.booking_id,
    venue: p.booking.venue,
    date: p.booking.date,
    start_hour: p.booking.start_hour,
    hours: p.booking.hours,
    reason: p.extra_reason as ExtraPaymentDetail['reason'],
    amount: p.received_amount ?? p.amount,
    refund: refundInfo ? { status: refundInfo.status, failure_reason: refundInfo.failure_reason, succeeded_at: refundInfo.succeeded_at } : null,
    paid_at: p.paid_at ? new Date(p.paid_at).toISOString() : null,
    receipt_no: p.receipt_no,
    refund_info: refundInfo,
    // 跟資料庫 create_extra_refund 同一條規則
    can_apply: !latest || (latest.status === 'failed' && (latest.failure_reason === 'invalid_account' || latest.failure_reason === 'retry_limit')),
    server_time: new Date().toISOString(),
  }
})
