// 未付款次數（migration 015，11/30）：資料庫的 unpaid_count 是 unpaid_month 那個月的次數，
// 一律算進付款期限的台北月份。不是這個月的，對現在來說就是 0 次（每月 1 日起重新算，02「未付款禁約」）。
import { todayTaipei } from './slot'

/** 現在在台北是哪個月，'YYYY-MM' */
export function taipeiMonth(now: Date = new Date()): string {
  return todayTaipei(now).slice(0, 7)
}

/** 這個月的未付款次數：unpaid_month 是這個月才算，不然是 0 */
export function currentUnpaidCount(u: { unpaid_count: number, unpaid_month: string | null }, now: Date = new Date()): number {
  return u.unpaid_month === taipeiMonth(now) ? u.unpaid_count : 0
}
