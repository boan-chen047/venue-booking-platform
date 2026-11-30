// 後台查詢共用的小工具：把網址上的日期、月份參數換成資料庫查詢用的時間範圍（都以台北時間為準）。
import { todayTaipei } from '#shared/utils/slot'
import { maskName } from '#shared/utils/mask'

const DAY_MS = 24 * 3600e3

/** 網址上的 date（YYYY-MM-DD）；沒帶或格式不對就用今天 */
export function dateParam(value: unknown): string {
  // 真的存在的日期才收（2026-02-30 這種 Date.parse 會進位成 3 月的不收，isCalendarDate 在 adminActions.ts）
  return typeof value === 'string' && isCalendarDate(value) ? value : todayTaipei()
}

/** 網址上的 month（YYYY-MM）；沒帶或格式不對就用這個月 */
export function monthParam(value: unknown): string {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : todayTaipei().slice(0, 7)
}

/** 某一天的下一天（YYYY-MM-DD） */
export function nextDate(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10)
}

/** 某個月的下個月 1 日（YYYY-MM-DD） */
export function nextMonthStart(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
}

/** 台北時間某一天 00:00 的那一刻（ISO 8601，給 timestamptz 欄位比大小用） */
export const taipeiStart = (date: string) => `${date}T00:00:00+08:00`

/** 某一天的時間範圍 [from, to) */
export function dayRange(date: string): { from: string, to: string } {
  return { from: taipeiStart(date), to: taipeiStart(nextDate(date)) }
}

/** 某個月的時間範圍 [from, to)，和這個月的日期範圍 */
export function monthRange(month: string): { from: string, to: string, firstDate: string, endDate: string } {
  const firstDate = `${month}-01`
  const endDate = nextMonthStart(month)
  return { from: taipeiStart(firstDate), to: taipeiStart(endDate), firstDate, endDate }
}

/** 後台列表上的顧客名字：遮罩；帳號已刪除（姓名清掉了）顯示「已刪除帳號」 */
export function customerLabel(user: { name: string | null, deleted_at?: string | null } | null | undefined): string {
  return user?.name && !user.deleted_at ? maskName(user.name) : '已刪除帳號'
}
