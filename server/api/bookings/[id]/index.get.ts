// GET /api/bookings/{id}：預約明細（04 API 表 B3、C1）。付款結果頁也是每 2 秒查這支。
// 只能看自己的；別人的預約跟不存在的一樣回 404，不讓人知道那個編號有沒有人用。
import type { BookingDetail, RefundInfo } from '#shared/types/booking'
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
      .select('id, user_id, date, start_hour, hours, amount, status, created_at, expires_at, cancelled_at, paid_at, venue:venues(id, name, type), payments(status, receipt_no, paid_at, payment_type, receipt_customer_name), refunds(id, status, amount, bank_code, account_masked, refund_receipt_no, succeeded_at, failure_reason, receipt_customer_name, created_at, confirming_since)')
      .eq('id', id).maybeSingle()
    if (error) dbError('booking.get', error)
    if (!data || data.user_id !== user.id || !data.venue) throw notFound()
    return data
  }
  let b = await load()

  // 最新的一筆退款（退款失敗後修改帳戶、自動重轉都會再新增一筆，編號最大的就是最新的）
  const newest = (rows: typeof b.refunds) => rows.reduce<(typeof rows)[number] | null>((x, y) => (!x || y.id > x.id ? y : x), null)

  // 退款還在等銀行（轉帳逾時）：先向銀行查一次，再回傳查完的結果。
  // 退款結果頁每 3 秒查這支，所以顧客停在結果頁時，不用等每分鐘的排程就看得到結果（C4 R3）
  const open = newest(b.refunds)
  if (open && shouldConfirm(open)) {
    try {
      await confirmRefund(open)
      b = await load()
    }
    catch (e) {
      // 查詢失敗不影響看明細：這次照舊顯示確認中，下次再查
      console.error('[refund] confirm', open.id, e)
    }
  }

  const now = Date.now()
  const created = Date.parse(b.created_at)
  const expires = Date.parse(b.expires_at)
  // 待付款但期限已過、排程還沒處理：以時間為準，畫面上就是已失效
  const status = (b.status === 'pending' && expires <= now ? 'expired' : b.status) as BookingDetail['status']
  // 成功的那筆付款（一筆預約最多一筆）
  const paid = b.payments.find(p => (p.status === 'paid' || p.status === 'refunded') && p.receipt_no && p.paid_at)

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
  const latest = newest(b.refunds)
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
      customer_name: latest.receipt_customer_name ?? '',
      created_at: new Date(latest.created_at).toISOString(),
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
    receipt: paid
      ? { receipt_no: paid.receipt_no!, paid_at: new Date(paid.paid_at!).toISOString(), payment_type: paid.payment_type, customer_name: paid.receipt_customer_name ?? '' }
      : null,
    can_cancel: canCancel,
    cancel_will_ban: cancelWillBan,
    late_reason: lateReason,
    refund,
  }
})
