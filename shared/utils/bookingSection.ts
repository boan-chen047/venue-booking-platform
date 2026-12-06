// 我的預約：一筆預約要顯示成什麼狀態、放在「正在進行」還是「已完成」（B3）。
// 12/07 使用者改：我的預約只放成立的預約，正在進行＝已付款、場次還沒結束；已完成＝已付款、沒有退款、場次結束了。
// 待付款、付款確認中、取消、退款都改到「付／退款」（shared/utils/billing.ts）；沒付款就結束的（自己取消、逾時失效）哪裡都不列。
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
 * 放哪一區（傳入的是 displayStatus 算出來的狀態）；null 是不放進我的預約：
 * - 已付款（場次還沒結束）→ 正在進行
 * - 已完成（已付款、場次結束；取消了的狀態會是取消中或已取消，不會是已完成）→ 已完成
 * - 其他（待付款、付款確認中、取消中、待退款、已取消、已失效）→ 不放，錢的事在付／退款處理
 */
export function sectionOf(status: BookingStatus): BookingSection | null {
  if (status === 'paid') return 'active'
  if (status === 'done') return 'done'
  return null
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
