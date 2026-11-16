// GET /api/admin/venues：場地設定（04 API 表 D1）。列出所有場地（含停用的）和今天以後的暫停開放。
import type { AdminVenues } from '#shared/types/admin'
import { todayTaipei } from '#shared/utils/slot'

export default defineEventHandler(async (event): Promise<AdminVenues> => {
  await requireAdmin(event)
  const db = useDb()

  const [venues, closures] = await Promise.all([
    db.from('venues').select('id, name, type, capacity, price_per_hour, open_hour, close_hour, equipment, notes, photo_urls, is_active').order('sort_order').order('id'),
    db.from('venue_closures').select('id, venue_id, date, start_hour, end_hour, reason').gte('date', todayTaipei()).order('date').order('start_hour'),
  ])
  if (venues.error) dbError('admin.venues.list', venues.error)
  if (closures.error) dbError('admin.venues.closures', closures.error)

  return { venues: venues.data ?? [], closures: closures.data ?? [] }
})
