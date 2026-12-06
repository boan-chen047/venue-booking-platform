// 首頁主視覺的「今日場況」數字（12/06 改版，Stitch 設計稿首頁大標旁的數字）。
// 使用者決定「改成現在實際的情況」：設計稿的數字是假的，這裡用資料庫裡的預約算真的。
// 純函式、不碰資料庫，方便寫單元測試；查資料在 server/api/stats/today.get.ts。
import { isBookable, type OpenRange } from './slot'
import { slotState, type OccupiedSlot } from './slotStatus'

/** 熱門時段要看幾個小時連在一起（設計稿畫的是 18:00–21:00，3 小時；也剛好是一筆預約最多能訂的時數） */
export const PEAK_WIDTH = 3
/** 熱門時段看最近幾天的預約 */
export const PEAK_DAYS = 30

/**
 * 今天還能預約的「場地 × 整點」有幾個：在場地開放時間內、還沒過預約截止（開場前 15 分鐘）、沒被訂走也沒暫停開放。
 * 保留中但付款期限已過、排程還沒釋放的，跟首頁卡片一樣當成空閒（slotState 的規則）。
 * @param venues 啟用中的場地和它們的開放時間
 * @param occupied 今天被占用的時段，依場地分組（venueStore 的 occupiedByVenue）
 */
export function countOpenSlots(
  date: string,
  venues: { id: number, range: OpenRange }[],
  occupied: Map<number, Map<number, OccupiedSlot>>,
  now: Date,
): number {
  let n = 0
  for (const v of venues) {
    for (let h = v.range.open; h < v.range.close; h++) {
      if (!isBookable(date, h, now)) continue
      if (slotState(occupied.get(v.id)?.get(h), null, now).status === 'free') n++
    }
  }
  return n
}

/**
 * 最熱門的連續 width 小時：每個整點被訂了幾次（hours 裡出現幾次），加總最多的那一段。
 * 一樣多時取比較早的。完全沒有預約回 null（首頁就不顯示熱門時段，不放假資料）。
 * @returns { start, end }：end 是結束的整點（18–21 表示 18:00 到 21:00）
 */
export function peakWindow(hours: number[], width: number = PEAK_WIDTH): { start: number, end: number } | null {
  if (!hours.length) return null
  const count = Array.from({ length: 24 }, () => 0)
  for (const h of hours) if (h >= 0 && h < 24) count[h]!++
  let best = -1
  let bestSum = 0
  for (let s = 0; s + width <= 24; s++) {
    let sum = 0
    for (let i = 0; i < width; i++) sum += count[s + i]!
    if (sum > bestSum) { best = s; bestSum = sum }
  }
  return best < 0 ? null : { start: best, end: best + width }
}
