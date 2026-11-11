// GET /api/venues：首頁場地卡片。
// ⚠ 現在讀 server/utils/fakeStore.ts 的假資料；接上 Supabase 後改成查 venues、bookings 資料表（04 第四章 API 表）。
// 回傳格式已經照 04 第六章（三），之後換成真資料時前端不用改。
import type { VenueCardData, VenuesResponse } from '#shared/types/venue'
import { bookableHours, dateOptions, defaultSlot, maxHours, type Slot } from '#shared/utils/slot'

export default defineEventHandler((event): VenuesResponse => {
  const q = getQuery(event)
  const now = new Date()
  const slot = pickSlot(q, now)
  const type = typeof q.type === 'string' ? q.type : ''
  const capacity = Number(q.capacity) || 0
  const availableOnly = q.available_only === 'true' || q.available_only === '1'

  const venues = VENUES.map((v): VenueCardData => {
    const s = rangeStatus(v.id, slot.date, slot.hour, slot.hours, now.getTime())
    return {
      id: v.id, type: v.type, name: v.name, photo_url: v.photo_urls[0] ?? null, price_per_hour: v.price_per_hour, capacity: v.capacity,
      status: s.status, hold_expires_at: s.expires ? new Date(s.expires).toISOString() : null,
    }
  }).filter(v => (!type || v.type === type) && v.capacity >= capacity && (!availableOnly || v.status === 'free'))

  return { slot, types: [...new Set(VENUES.map(v => v.type))], venues }
})

// 參數不對（日期超出 30 天、時段已過截止、時數超過關門時間）就退回預設時段，不回錯誤：首頁一定要有東西看
function pickSlot(q: Record<string, unknown>, now: Date): Slot {
  const fallback = defaultSlot(now)
  const date = String(q.date ?? '')
  const hour = Number(q.hour)
  if (!dateOptions(now).includes(date) || !bookableHours(date, now).includes(hour)) return fallback
  const hours = Math.min(Math.max(Number(q.hours) || 1, 1), maxHours(hour))
  return { date, hour, hours }
}
