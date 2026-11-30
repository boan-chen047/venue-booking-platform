// 選連續時段（設計稿「選時段」、功能清單 B2）：點一下開始的時段，再點結束的時段，中間自動連起來，最多連續 3 小時。
import { MAX_HOURS } from './slot'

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
  // 已經選好一段、點這段裡面的：縮短到點的那個為止（11/30 使用者回報：選 16～18 再點 17，應該變 16～17，原本會跳成只剩 17）。
  // 點開頭那個只留開頭；點這段外面的照舊從點的那個重新開始
  if (current && current.start !== current.end && hour >= current.start && hour <= current.end) {
    return { range: { start: current.start, end: hour }, warning: null }
  }
  // 還沒選，或已經選好一段、點這段外面：從這次點的重新開始
  if (!current || current.start !== current.end) return { range: { start: hour, end: hour }, warning: null }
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
  for (let h = start; h <= end; h++) {
    if (!free.includes(h)) return { range: { start: hour, end: hour }, warning: null }
  }
  return { range: { start, end }, warning }
}
