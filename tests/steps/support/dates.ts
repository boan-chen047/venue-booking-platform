// 情境裡的日期怎麼對到真的日期。
//
// 情境照共同假資料寫「今天是 2026/11/06」，但資料庫用真的時間（保留 15 分鐘、付款期限都是資料庫的 now()），
// 沒辦法把「現在」固定在 11/06。所以把情境的日期當成「離今天幾天」：
//   今天是 11/06、預約 11/10 → 真的今天往後 4 天
//   12/05（第 30 天）→ 真的今天往後 29 天
// 規則都是以「今天起第幾天」算的，換算後結果一樣。
// 分鐘、秒的邊界（開場前 15 分鐘、第 13 分鐘）不靠這裡：
//   * 「N 分鐘前送出」直接把資料庫裡那筆預約的時間往前調
//   * 「現在是 18:45」這種固定時刻的例子，由單元測試（tests/unit/shared/utils/slot.test.ts）檢查
import { todayTaipei } from '../../../shared/utils/slot'

const DAY = 24 * 3600e3

/** 「2026/11/06」「11/10」「2026-11-06」→ 情境裡的日期 YYYY-MM-DD。只寫月日的，年份跟今天一樣 */
export function parseScenarioDate(text: string, anchor: string): string {
  const m = text.trim().match(/^(?:(\d{4})[/-])?(\d{1,2})[/-](\d{1,2})$/)
  if (!m) throw new Error(`看不懂的日期：${text}`)
  const year = m[1] ?? anchor.slice(0, 4)
  return `${year}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)
}

/** 情境日期 → 真的日期 */
export function realDate(text: string, anchor: string): string {
  const offset = Math.round((Date.parse(`${parseScenarioDate(text, anchor)}T00:00:00Z`) - Date.parse(`${anchor}T00:00:00Z`)) / DAY)
  return addDays(todayTaipei(), offset)
}

/** 真的日期某個整點，台北時間的那一刻 */
export function taipeiTime(date: string, hour: number, minute = 0): Date {
  return new Date(`${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+08:00`)
}

/** 畫面上 toLocaleDateString('zh-TW') 的寫法：2026/12/1 */
export function zhDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return `${y}/${m}/${d}`
}

/**
 * 「N 分鐘前」「已經過了 N 分鐘」往前調時多留的時間。
 * 資料庫的時間是 Supabase 的時鐘，判斷到了沒（能不能付款、該不該查詢、要不要標紅）是開發伺服器用本機的時鐘；
 * 本機慢一點點（11/28 實測慢約 1 秒），剛好 N 分鐘整就會被當成還不到。多留 3 秒等於「至少過了 N 分鐘」，跟情境的意思一樣。
 */
export const CLOCK_MARGIN_MS = 3000

const TAIPEI_MS = 8 * 3600e3 // 台灣固定 UTC+8，沒有日光節約

/**
 * 未付款禁約的到期日：台灣時間的「一個月後的同一天、同一時間」（migration 019）。
 * 那個月沒有同一天就取最後一天（1/31 → 2/28），跟 PostgreSQL 的 interval '1 month' 一樣；
 * 不用 Date 的 setMonth：它照電腦的時區算，而且 1/31 會跑到 3/3
 */
export function oneMonthLaterTaipei(at: Date): Date {
  const t = new Date(at.getTime() + TAIPEI_MS) // 用 UTC 的欄位讀台灣的牆上時間
  const year = t.getUTCFullYear()
  const month = t.getUTCMonth() + 1
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const day = Math.min(t.getUTCDate(), lastDay)
  return new Date(Date.UTC(year, month, day, t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds(), t.getUTCMilliseconds()) - TAIPEI_MS)
}
