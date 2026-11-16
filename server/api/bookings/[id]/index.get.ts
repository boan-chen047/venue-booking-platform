// GET /api/bookings/{id}：預約明細（04 API 表 B3、C1）。付款結果頁也是每 2 秒查這支。
// 只能看自己的；別人的預約跟不存在的一樣回 404，不讓人知道那個編號有沒有人用。
import type { BookingDetail, RefundInfo } from '#shared/types/booking'
import { CUTOFF_MINUTES } from '#shared/utils/slot'

const PAY_WINDOW_MS = 13 * 60e3 // 送出後 13 分鐘內才能按「前往付款」（資料庫函式 start_payment 也是這個數字）

export default defineEventHandler(async (event): Promise<BookingDetail> => {
  const user = await requireMember(event)
  const id = Number(getRouterParam(event, 'id'))
  const notFound = () => createError({ statusCode: 404, statusMessage: 'NOT_FOUND', data: { code: 'NOT_FOUND' } })
  if (!Number.isInteger(id) || id <= 0) throw notFound()

  // venue:venues(...)、payments(...)：順著外鍵把場地和這筆預約的付款一起帶回來
  const { data: b, error } = await useDb().from('bookings')
    .select('id, user_id, date, start_hour, hours, amount, status, created_at, expires_at, venue:venues(id, name, type), payments(status, receipt_no, paid_at, payment_type, receipt_customer_name), refunds(status, amount, bank_code, account_masked, refund_receipt_no, succeeded_at, failure_reason, receipt_customer_name, created_at)')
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

  // 場次開始的那一刻（台北時間）；已付款的要在這之前 15 分鐘取消
  const startsAt = Date.parse(`${b.date}T${String(b.start_hour).padStart(2, '0')}:00:00+08:00`)
  const canCancel = status === 'pending' || (status === 'paid' && now <= startsAt - CUTOFF_MINUTES * 60e3)

  // 最新的一筆退款（退款失敗後修改帳戶會再新增一筆）。銀行名稱另外查，退款表只存代號
  const latest = [...b.refunds].sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at))[0]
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
    refund,
  }
})
