// GET /api/stats/today：首頁大標旁的「今日場況」（12/06 改版，Stitch 設計稿首頁）。
// 使用者決定數字要是「現在實際的情況」，所以全部用資料庫算：
//   open_slots：今天還能預約的場地 × 整點數（跟首頁卡片同一套空閒規則）
//   booked_count：登入的人自己今天已成立的預約筆數，沒登入是 0（12/23 使用者決定，原本是全館的）
//   peak：近 30 天已成立預約最集中的連續 3 小時，沒有預約就不給（畫面不顯示，不放假資料）
// 不用登入。open_slots、peak 是全館的總數，不含任何人的資料。
import type { TodayStats } from '#shared/types/venue'
import { todayTaipei, venueRange } from '#shared/utils/slot'
import { PEAK_DAYS, countOpenSlots, peakWindow } from '#shared/utils/todayStats'

export default defineEventHandler(async (event): Promise<TodayStats> => {
  const now = new Date()
  const date = todayTaipei(now)
  const from = new Date(Date.parse(`${date}T00:00:00Z`) - (PEAK_DAYS - 1) * 24 * 3600e3).toISOString().slice(0, 10)

  const meId = await currentUserId(event)
  const [venues, occupied, booked, hours] = await Promise.all([
    listActiveVenues(),
    occupiedByVenue(date),
    meId ? countMyBookings(meId, date) : 0,
    establishedHours(from, date),
  ])

  return {
    date,
    open_slots: countOpenSlots(date, venues.map(v => ({ id: v.id, range: venueRange(v) })), occupied, now),
    booked_count: booked,
    peak: peakWindow(hours),
  }
})
