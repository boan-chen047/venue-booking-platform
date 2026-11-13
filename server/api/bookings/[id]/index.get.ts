// GET /api/bookings/{id}：預約明細（04 API 表 B3、C1）。付款結果頁也是每 2 秒查這支。
// 只能看自己的；別人的預約跟不存在的一樣回 404，不讓人知道那個編號有沒有人用。
import type { BookingDetail } from '#shared/types/booking'

const PAY_WINDOW_MS = 13 * 60e3 // 送出後 13 分鐘內才能按「前往付款」（資料庫函式 start_payment 也是這個數字）

export default defineEventHandler(async (event): Promise<BookingDetail> => {
  const user = await requireMember(event)
  const id = Number(getRouterParam(event, 'id'))
  const notFound = () => createError({ statusCode: 404, statusMessage: 'NOT_FOUND', data: { code: 'NOT_FOUND' } })
  if (!Number.isInteger(id) || id <= 0) throw notFound()

  // venue:venues(...)、payments(...)：順著外鍵把場地和這筆預約的付款一起帶回來
  const { data: b, error } = await useDb().from('bookings')
    .select('id, user_id, date, start_hour, hours, amount, status, created_at, expires_at, venue:venues(id, name, type), payments(status, receipt_no, paid_at, payment_type, receipt_customer_name)')
    .eq('id', id).maybeSingle()
  if (error) dbError('booking.get', error)
  if (!b || b.user_id !== user.id || !b.venue) throw notFound()

  const now = Date.now()
  const created = Date.parse(b.created_at)
  const expires = Date.parse(b.expires_at)
  // 待付款但期限已過、排程還沒處理：以時間為準，畫面上就是已失效
  const status = (b.status === 'pending' && expires <= now ? 'expired' : b.status) as BookingDetail['status']
  // 成功的那筆付款（一筆預約最多一筆）
  const paid = b.payments.find(p => (p.status === 'paid' || p.status === 'refunded') && p.receipt_no && p.paid_at)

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
  }
})
