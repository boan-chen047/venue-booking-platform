// 選連續時段（設計稿「選時段」、功能清單 B2）：點一下開始的時段，再點結束的時段，中間自動連起來，最多連續 3 小時。
// 選好一段後，點裡面的會縮短、點外面的會接著延伸（11/30）。
import type { SlotStatus } from '../types/status'
import { formatHour, MAX_HOURS } from './slot'

export interface HourRange {
  start: number // 開始的整點
  end: number // 最後一個時段的整點（含），15～16 代表 15:00–17:00
}

export interface PickResult {
  range: HourRange | null
  warning: 'max' | null // 'max'：點超過 3 小時，只選到 3 小時
}

/**
 * @param current 目前選的範圍
 * @param hour 這次點的整點
 * @param free 能選的整點（空閒、還沒過截止）
 */
export function pickRange(current: HourRange | null, hour: number, free: number[]): PickResult {
  if (!free.includes(hour)) return { range: current, warning: null }
  if (current && current.start !== current.end) {
    // 已經選好一段、點這段裡面的：縮短到點的那個為止（11/30 使用者回報：選 16～18 再點 17，應該變 16～17，原本會跳成只剩 17）。
    // 點開頭那個只留開頭
    if (hour >= current.start && hour <= current.end) return { range: { start: current.start, end: hour }, warning: null }
    // 點這段外面的：連起來不超過 3 小時、中間都空著就接著延伸（11/30 使用者回報：選 11～12 再點 13，應該變 11～13，原本會跳成只剩 13）；
    // 連起來會超過 3 小時或中間有不能訂的，從點的那個重新開始
    const start = Math.min(current.start, hour)
    const end = Math.max(current.end, hour)
    if (end - start + 1 <= MAX_HOURS && allFree(start, end, free)) return { range: { start, end }, warning: null }
    return { range: { start: hour, end: hour }, warning: null }
  }
  // 還沒選：從這次點的開始
  if (!current) return { range: { start: hour, end: hour }, warning: null }
  if (current.start === hour) return { range: null, warning: null }

  const anchor = current.start
  let start = Math.min(anchor, hour)
  let end = Math.max(anchor, hour)
  let warning: PickResult['warning'] = null
  if (end - start + 1 > MAX_HOURS) {
    warning = 'max'
    // 從先點的那個往點的方向延伸 3 小時
    if (hour > anchor) end = anchor + MAX_HOURS - 1
    else start = anchor - MAX_HOURS + 1
  }
  if (!allFree(start, end, free)) return { range: { start: hour, end: hour }, warning: null }
  return { range: { start, end }, warning }
}

function allFree(start: number, end: number, free: number[]): boolean {
  for (let h = start; h <= end; h++) if (!free.includes(h)) return false
  return true
}

/**
 * 從網址帶回選好的時段（登入回來、從首頁或場地頁點「預約」）：整段都還空著才整段選好。
 * 有一段沒了：開始的沒了就不選；後面的沒了只留開始那一個。lost 是沒了的第一個整點，畫面要說明原因（A1）。
 * 網址沒帶時段、或被改成不是整點的字，不選也不說明。
 * @param hour 網址上的 hour
 * @param hours 網址上的 hours（幾小時）
 * @param free 能選的整點（空閒、還沒過截止）
 */
export function restoreRange(hour: unknown, hours: unknown, free: number[]): { range: HourRange | null, lost: number | null } {
  if (typeof hour !== 'string' || !/^\d{1,2}$/.test(hour) || Number(hour) > 23) return { range: null, lost: null }
  const start = Number(hour)
  if (!free.includes(start)) return { range: null, lost: start }
  const n = Math.min(Math.max(Math.floor(Number(hours)) || 1, 1), MAX_HOURS)
  for (let h = start + 1; h < start + n; h++) if (!free.includes(h)) return { range: { start, end: start }, lost: h }
  return { range: { start, end: start + n - 1 }, lost: null }
}

/** 選好的時段為什麼沒了。status 是現在的狀態；free 表示還空著但過了截止，undefined 表示這個整點沒開放 */
export function lostSlotText(hour: number, status: SlotStatus | undefined): string {
  const at = formatHour(hour)
  switch (status) {
    case 'held': return `${at} 已經被別人保留了`
    case 'booked': return `${at} 已經被預約了`
    case 'mine': return `${at} 你已經保留了，請到「我的預約」付款`
    case 'closed': return `${at} 暫停開放`
    case 'free': return `${at} 已經過了預約截止時間（開場前 15 分鐘）`
    default: return `${at} 不在開放時間內`
  }
}
