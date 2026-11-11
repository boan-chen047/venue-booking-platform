// GET /api/venues/{id}/slots?date=：這個場地那一天每個整點的狀態，選連續時段時用（04 API 表 B2）。
// ⚠ 現在讀 server/utils/fakeStore.ts；接上 Supabase 後改查 bookings、venue_closures。
import type { DaySlots } from '#shared/types/venue'
import { CLOSE_HOUR, OPEN_HOUR, dateOptions, defaultSlot } from '#shared/utils/slot'

export default defineEventHandler((event): DaySlots => {
  const id = Number(getRouterParam(event, 'id'))
  const v = VENUES.find(x => x.id === id)
  if (!v) throw createError({ statusCode: 404, statusMessage: 'VENUE_NOT_FOUND' })
  const q = String(getQuery(event).date ?? '')
  const date = dateOptions().includes(q) ? q : defaultSlot().date
  const now = Date.now()
  const slots = []
  for (let hour = OPEN_HOUR; hour < CLOSE_HOUR; hour++) {
    const s = hourStatus(id, date, hour, now)
    slots.push({ hour, status: s.status, price: v.price_per_hour, hold_expires_at: s.expires ? new Date(s.expires).toISOString() : null })
  }
  return { date, slots }
})
