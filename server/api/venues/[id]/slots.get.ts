// GET /api/venues/{id}/slots?date=：這個場地那一天每個整點的狀態，選連續時段時用（04 API 表 B2）。
// 只回狀態代碼；「已過」「已過截止」由前端依現在時間判斷（後端不知道使用者什麼時候看畫面）。
import type { DaySlots } from '#shared/types/venue'
import { dateOptions, defaultSlot, venueRange } from '#shared/utils/slot'
import { slotState } from '#shared/utils/slotStatus'

export default defineEventHandler(async (event): Promise<DaySlots> => {
  const id = Number(getRouterParam(event, 'id'))
  const v = await getActiveVenue(id)
  if (!v) throw createError({ statusCode: 404, statusMessage: 'NOT_FOUND', data: { code: 'NOT_FOUND' } })

  const q = String(getQuery(event).date ?? '')
  const now = new Date()
  const range = venueRange(v)
  const date = dateOptions(now, range).includes(q) ? q : defaultSlot(now, range).date
  const [occupied, meId] = await Promise.all([occupiedByVenue(date, id), currentUserId(event)])
  const hours = occupied.get(id)

  const slots = []
  for (let hour = v.open_hour; hour < v.close_hour; hour++) {
    const s = slotState(hours?.get(hour), meId, now)
    slots.push({ hour, status: s.status, price: v.price_per_hour, hold_expires_at: s.hold_expires_at })
  }
  return { date, slots }
})
