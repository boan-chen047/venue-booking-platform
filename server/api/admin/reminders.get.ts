// GET /api/admin/reminders?month=：後台「排程紀錄」裡推播失敗的 LINE 提醒（04 API 表 E2，11/26 決定放在這一頁）。
// 只列推了還是失敗的，一筆預約一列，新的在上面。只列跟自己同一邊的：正式網站列真的顧客，開發模式列測試帳號。
import type { AdminReminders } from '#shared/types/admin'

export default defineEventHandler(async (event): Promise<AdminReminders> => {
  await requireAdmin(event)
  const month = monthParam(getQuery(event).month)
  const range = monthRange(month)
  const { data, error } = await useDb().from('line_reminders')
    .select('id, attempts, error, updated_at, booking:bookings!inner(date, start_hour, hours, venue:venues!inner(name)), user:users!inner(name, deleted_at, is_test)')
    .eq('status', 'failed')
    .eq('user.is_test', Boolean(import.meta.dev))
    .gte('created_at', range.from).lt('created_at', range.to)
    .order('id', { ascending: false })
    .limit(200)
  if (error) dbError('admin.reminders', error)
  return {
    items: (data ?? []).map(r => ({
      id: r.id,
      customer: customerLabel(r.user),
      venue_name: r.booking.venue.name,
      date: r.booking.date,
      start_hour: r.booking.start_hour,
      hours: r.booking.hours,
      attempts: r.attempts,
      error: r.error,
      updated_at: new Date(r.updated_at).toISOString(),
    })),
  }
})
