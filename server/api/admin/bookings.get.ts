// GET /api/admin/bookings?date=：預約總覽（04 API 表 D2）。一天裡所有啟用場地的預約與暫停開放。
// 只列還占著時段的預約：待付款（還沒過期）、付款確認中、已付款、取消中。
import type { AdminOverview } from '#shared/types/admin'
import { overlapHours } from '#shared/utils/slot'

export default defineEventHandler(async (event): Promise<AdminOverview> => {
  await requireAdmin(event)
  const date = dateParam(getQuery(event).date)
  const db = useDb()

  const [venues, bookings, closures] = await Promise.all([
    db.from('venues').select('id, name, open_hour, close_hour').eq('is_active', true).order('sort_order').order('id'),
    db.from('bookings').select('id, venue_id, start_hour, hours, status, expires_at, user:users(name, deleted_at), slots:booking_slots(hour)')
      .eq('date', date).in('status', ['pending', 'payment_confirming', 'paid', 'cancelling']),
    db.from('venue_closures').select('id, venue_id, start_hour, end_hour, reason').eq('date', date),
  ])
  if (venues.error) dbError('admin.bookings.venues', venues.error)
  if (bookings.error) dbError('admin.bookings.list', bookings.error)
  if (closures.error) dbError('admin.bookings.closures', closures.error)

  const now = Date.now()
  const active = new Set((venues.data ?? []).map(v => v.id))
  const list = (bookings.data ?? [])
    // 過了付款期限的待付款，排程還沒處理：時段其實已經放出來了，不列
    .filter(b => active.has(b.venue_id) && !(b.status === 'pending' && Date.parse(b.expires_at) <= now))
    // 晚到付款轉退款的「取消中」本來就沒占時段：畫上去會蓋掉同一格別人真正的預約
    .filter(b => b.status !== 'cancelling' || (b.slots ?? []).length > 0)
    .map(b => ({
      id: b.id,
      venue_id: b.venue_id,
      start_hour: b.start_hour,
      hours: b.hours,
      status: b.status as AdminOverview['bookings'][number]['status'],
      customer: customerLabel(b.user),
      expires_at: new Date(b.expires_at).toISOString(),
    }))
  const closed = (closures.data ?? []).filter(c => active.has(c.venue_id))

  // 使用率：已付款時數 ÷（開放時數 − 暫停開放時數）
  const openHours = (venues.data ?? []).reduce((sum, v) => sum + (v.close_hour - v.open_hour), 0)
  // 暫停開放只扣跟場地目前開放時間重疊的部分（11/30：開放時間可以改了，以前設的暫停可能有一段已經不在開放時間內）
  const hoursOf = new Map((venues.data ?? []).map(v => [v.id, v]))
  const closedHours = closed.reduce((sum, c) => {
    const v = hoursOf.get(c.venue_id)
    return sum + (v ? overlapHours(c.start_hour, c.end_hour, v.open_hour, v.close_hour) : 0)
  }, 0)
  const paid = list.filter(b => b.status === 'paid')
  const paidHours = paid.reduce((sum, b) => sum + b.hours, 0)
  const available = openHours - closedHours

  return {
    date,
    venues: venues.data ?? [],
    bookings: list,
    closures: closed,
    kpi: {
      paid_count: paid.length,
      pending_count: list.filter(b => b.status === 'pending' || b.status === 'payment_confirming').length,
      usage_pct: available > 0 ? Math.round((paidHours / available) * 100) : 0,
    },
  }
})
