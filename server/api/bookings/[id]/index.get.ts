// GET /api/bookings/{id}：預約明細（04 API 表 B3、C1）。付款結果頁也是每 2 秒查這支。
// 只能看自己的；別人的預約跟不存在的一樣回 404，不讓人知道那個編號有沒有人用。
import type { BookingDetail, RefundInfo } from '#shared/types/booking'
import { hasLateReturnChecking } from '#shared/utils/latePayment'
import { canCancelPaid } from '#shared/utils/slot'

const PAY_WINDOW_MS = 13 * 60e3 // 送出後 13 分鐘內才能按「前往付款」（資料庫函式 start_payment 也是這個數字）

export default defineEventHandler(async (event): Promise<BookingDetail> => {
  const user = await requireMember(event)
  const id = Number(getRouterParam(event, 'id'))
  const notFound = () => createError({ statusCode: 404, statusMessage: 'NOT_FOUND', data: { code: 'NOT_FOUND' } })
  if (!Number.isInteger(id) || id <= 0) throw notFound()

  // venue:venues(...)、payments(...)：順著外鍵把場地和這筆預約的付款、退款一起帶回來
  const load = async () => {
    const { data, error } = await useDb().from('bookings')
      .select('id, user_id, date, start_hour, hours, amount, status, created_at, expires_at, cancelled_at, paid_at, venue:venues(id, name, type), payments(status, receipt_no, paid_at, payment_type, receipt_customer_name, returned_at, query_count, extra_reason), refunds(id, status, amount, bank_code, account_masked, refund_receipt_no, succeeded_at, failure_reason, reason, receipt_customer_name, created_at, confirming_since)')
      .eq('id', id).maybeSingle()
    if (error) dbError('booking.get', error)
    if (!data || data.user_id !== user.id || !data.venue) throw notFound()
    return data
  }
  const b = await load()

  // 最新的一筆退款（退款失敗後修改帳戶、自動重轉都會再新增一筆，編號最大的就是最新的）
  const newest = (rows: typeof b.refunds) => rows.reduce<(typeof rows)[number] | null>((x, y) => (!x || y.id > x.id ? y : x), null)
  // 這支只讀。確認中的退款由退款結果頁呼叫的 POST /api/bookings/{id}/refund-check 和每分鐘的排程向銀行查（11/27 修 L4）

  const now = Date.now()
  const created = Date.parse(b.created_at)
  const expires = Date.parse(b.expires_at)
  // 待付款但期限已過、排程還沒處理：以時間為準，畫面上就是已失效
  const status = (b.status === 'pending' && expires <= now ? 'expired' : b.status) as BookingDetail['status']
  // 成功、用來成立預約的那筆付款（一筆預約最多一筆）。重複付款、金額不符的另外在付／退款處理（12/07 ACID 檢查 F3）
  const paid = b.payments.find(p => (p.status === 'paid' || p.status === 'refunded') && !p.extra_reason && p.receipt_no && p.paid_at)

  // 已付款的要在開場前 15 分鐘以前取消（跟預約的期限同一條規則，資料庫函式 cancel_booking 也是）
  const canCancel = status === 'pending' || (status === 'paid' && canCancelPaid(b.date, b.start_hour, new Date(now)))

  // 待付款的：這次取消是不是今天第 5 次，會被禁止預約 3 天（C2 規則 7）。資料庫函式跟 cancel_booking 用同一個算法
  let cancelWillBan = false
  if (status === 'pending') {
    const { data: count, error: countError } = await useDb().rpc('pending_cancels_today', { p_user_id: user.id })
    if (countError) dbError('booking.get.cancels', countError)
    cancelWillBan = (count ?? 0) >= 4
  }

  // 待退款的原因（審查報告 L1）：自己取消後才付款／付款時場次已經開始／時段被訂走或暫停開放
  let lateReason: BookingDetail['late_reason'] = null
  if (status === 'refund_pending') {
    if (b.cancelled_at) lateReason = 'cancelled'
    else if (b.paid_at && Date.parse(b.paid_at) >= Date.parse(`${b.date}T00:00:00+08:00`) + b.start_hour * 3600e3) lateReason = 'started'
    else lateReason = 'taken'
  }

  // 銀行名稱另外查，退款表只存代號
  const latest = newest(b.refunds.filter(r => r.reason !== 'extra_payment'))
  let refund: RefundInfo | null = null
  if (latest) {
    const { data: bank, error: bankError } = await useDb().from('banks').select('name').eq('code', latest.bank_code).maybeSingle()
    if (bankError) dbError('booking.get.bank', bankError)
    refund = {
      status: latest.status as RefundInfo['status'],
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
      auto_check_stopped: autoCheckStopped(latest, now),
    }
  }

  return {
    id: b.id,
    venue: b.venue,
    date: b.date,
    start_hour: b.start_hour,
    hours: b.hours,
    amount: b.amount,
    status,
    created_at: new Date(created).toISOString(),
    expires_at: new Date(expires).toISOString(),
    can_pay: status === 'pending' && now < created + PAY_WINDOW_MS,
    pay_before: new Date(created + PAY_WINDOW_MS).toISOString(),
    server_time: new Date(now).toISOString(),
    receipt: paid
      ? { receipt_no: paid.receipt_no!, paid_at: new Date(paid.paid_at!).toISOString(), payment_type: paid.payment_type, customer_name: paid.receipt_customer_name ?? '' }
      : null,
    can_cancel: canCancel,
    cancel_will_ban: cancelWillBan,
    late_reason: lateReason,
    // 看資料庫的原始狀態（b.status），不是上面以時間換算的 status：期限剛過、排程還沒處理的不算
    late_payment_checking: hasLateReturnChecking(b.status, b.payments),
    refund,
  }
})
