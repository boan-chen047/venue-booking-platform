// 後台各頁共用的文字整理。
import { todayTaipei } from '#shared/utils/slot'

/** 「11/08 14:38」台北時間（後台列表用，同一年的資料不用每列都寫年份） */
export function shortDateTime(iso: string): string {
  return new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}

/** 「2026/11/08」台北時間 */
export function dateText(iso: string): string {
  return new Date(iso).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' })
}

/** 12345 → $12,345 */
export const money = (n: number) => `$${n.toLocaleString('en-US')}`

/** 月份下拉的選項：這個月往回 12 個月（YYYY-MM，由新到舊）。不用 <input type="month">：Firefox、Safari 電腦版不支援 */
export function recentMonths(count = 12): string[] {
  const [y, m] = todayTaipei().split('-').map(Number) as [number, number]
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1))
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
  })
}

/** 2026-11 → 2026 年 11 月 */
export function monthText(month: string): string {
  const [y, m] = month.split('-')
  return `${y} 年 ${Number(m)} 月`
}
