// 我的預約：一筆預約要顯示成什麼狀態、放在「正在進行」還是「已完成」（B3）。
// 兩區不是資料庫裡的狀態，是用場次時間和現在時間比出來的（04 第一章 bookings），所以寫成前後端共用的函式、有單元測試。
import type { BookingStatus } from '../types/status'

/** 列表的兩區：active 正在進行、done 已完成 */
export type BookingSection = 'active' | 'done'

/** 判斷要用到的欄位（bookings 資料表的一部分） */
export interface SectionInput {
  status: string
  date: string // 台北日期 YYYY-MM-DD
  start_hour: number
  hours: number
  expires_at: string
}

const HOUR = 60 * 60 * 1000
const TPE_OFFSET = 8 * HOUR // 台北比 UTC 快 8 小時

/** 場次結束的那一刻（台北日期 date 的 start_hour + hours 點） */
export function sessionEnd(b: Pick<SectionInput, 'date' | 'start_hour' | 'hours'>): Date {
  return new Date(Date.parse(`${b.date}T00:00:00Z`) - TPE_OFFSET + (b.start_hour + b.hours) * HOUR)
}

/**
 * 畫面上要顯示的狀態：
 * - 待付款但已經過了付款期限、排程還沒處理 → 已失效（以時間為準，跟首頁卡片、預約明細一致）
 * - 已付款而且場次結束了 → 已完成（done 不是資料庫狀態）
 */
export function displayStatus(b: SectionInput, now: Date = new Date()): BookingStatus {
  if (b.status === 'pending' && Date.parse(b.expires_at) <= now.getTime()) return 'expired'
  if (b.status === 'paid' && sessionEnd(b).getTime() <= now.getTime()) return 'done'
  return b.status as BookingStatus
}

/**
 * 放哪一區（傳入的是 displayStatus 算出來的狀態）：
 * - 已完成、已取消、已失效 → 已完成
 * - 其他都在正在進行。取消中、待退款就算場次時間過了也留著：退款還沒成功，顧客可能要修改帳戶（B3 規則 5）
 */
export function sectionOf(status: BookingStatus): BookingSection {
  return status === 'done' || status === 'cancelled' || status === 'expired' ? 'done' : 'active'
}

/** 每一區可以篩選的狀態（下拉選單的選項，也是後端接受的值） */
export const SECTION_STATUSES: Record<BookingSection, BookingStatus[]> = {
  active: ['pending', 'payment_confirming', 'paid', 'cancelling', 'refund_pending'],
  done: ['done', 'cancelled', 'expired'],
}

/** 場次開始時間的毫秒數，排序用 */
function sessionStart(b: Pick<SectionInput, 'date' | 'start_hour'>): number {
  return Date.parse(`${b.date}T00:00:00Z`) - TPE_OFFSET + b.start_hour * HOUR
}

/** 排序：正在進行的場次時間由近到遠（最先看到下一場）；已完成的由新到舊（B3-Q1）。同一時間的用編號分先後，順序才固定 */
export function compareBookings<T extends Pick<SectionInput, 'date' | 'start_hour'> & { id: number }>(section: BookingSection): (a: T, b: T) => number {
  const dir = section === 'active' ? 1 : -1
  return (a, b) => dir * (sessionStart(a) - sessionStart(b) || a.id - b.id)
}
