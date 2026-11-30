// GET /api/venues：首頁場地卡片（04 API 表、第六章（三））。
// 查啟用中的場地，加上「所選時段」的狀態；整段都沒人訂才算空閒。
import type { VenueCardData, VenuesResponse } from '#shared/types/venue'
import { bookableHours, dateOptions, defaultSlot, distinctRanges, isWithinHours, maxHours, venueRange, type OpenRange, type Slot } from '#shared/utils/slot'

export default defineEventHandler(async (event): Promise<VenuesResponse> => {
  const q = getQuery(event)
  const now = new Date()
  const type = typeof q.type === 'string' ? q.type : ''
  const capacity = Number(q.capacity) || 0
  const availableOnly = q.available_only === 'true' || q.available_only === '1'

  // 場地先查：時段選單只列至少一個啟用場地有開的整點（各場地開放時間可以不同，後台 D1 可以改）
  const all = await listActiveVenues()
  const ranges = distinctRanges(all.map(venueRange))
  const slot = pickSlot(q, now, ranges)
  const [occupied, meId] = await Promise.all([occupiedByVenue(slot.date), currentUserId(event)])

  const venues = all.map((v): VenueCardData => {
    // 選的時段不在這個場地的開放時間內：卡片顯示「非開放時段」、沒有按鈕（11/30 決定，D1 規則 3）
    const s = isWithinHours(slot.hour, slot.hours, venueRange(v))
      ? venueRangeState(occupied.get(v.id), slot.hour, slot.hours, meId, now)
      : { status: 'outside' as const, hold_expires_at: null }
    return {
      id: v.id, type: v.type, name: v.name, photo_url: v.photo_urls[0] ?? null, price_per_hour: v.price_per_hour, capacity: v.capacity,
      status: s.status, hold_expires_at: s.hold_expires_at,
    }
  }).filter(v => (!type || v.type === type) && v.capacity >= capacity && (!availableOnly || v.status === 'free'))

  // 類型清單用「所有」啟用中的場地算，不受篩選影響，下拉選單才不會越選越少
  return { slot, ranges, types: [...new Set(all.map(v => v.type))], venues }
})

// 參數不對（日期超出 30 天、時段已過截止、時數超過關門時間）就退回預設時段，不回錯誤：首頁一定要有東西看
function pickSlot(q: Record<string, unknown>, now: Date, range: OpenRange[]): Slot {
  const fallback = defaultSlot(now, range)
  const date = String(q.date ?? '')
  const hour = Number(q.hour)
  if (!dateOptions(now, range).includes(date) || !bookableHours(date, now, range).includes(hour)) return fallback
  const hours = Math.min(Math.max(Math.trunc(Number(q.hours)) || 1, 1), maxHours(hour, range))
  return { date, hour, hours }
}
