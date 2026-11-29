// 預約明細與付款的 API 格式（04 API 表 B3、C1）。前端和後端共用。
import type { BookingStatus, RefundStatus } from './status'

/** GET /api/bookings/{id}：預約明細。付款結果頁也是每 2 秒查這支 */
export interface BookingDetail {
  id: number
  venue: { id: number, name: string, type: string }
  date: string // 2026-11-20（台北時間）
  start_hour: number
  hours: number
  amount: number
  /** 待付款但已經過了付款期限、排程還沒來得及處理的，這裡直接給 expired */
  status: Exclude<BookingStatus, 'done'>
  created_at: string
  /** 付款期限（送出後 15 分鐘）；只有待付款有意義 */
  expires_at: string
  /** 還能不能按「前往付款」：待付款，而且送出未滿 13 分鐘 */
  can_pay: boolean
  /** 最晚幾點前要按「前往付款」（送出後 13 分鐘） */
  pay_before: string
  /** 付款收據；還沒付款成功是 null */
  receipt: { receipt_no: string, paid_at: string, payment_type: string | null, customer_name: string } | null
  /** 現在能不能取消：待付款隨時可以；已付款要在開場前 15 分鐘以前 */
  can_cancel: boolean
  /**
   * 待付款的：這次取消會不會被禁止預約 3 天（今天已經自己取消了 4 筆待付款，這是第 5 次；C2 規則 7，11/26）。
   * 取消頁和「取消並重新預約」按下去之前要先提醒。其他狀態一律 false
   */
  cancel_will_ban: boolean
  /**
   * 待退款的原因（付款結果頁、預約明細的說明用；審查報告 L1）：
   *   cancelled  顧客自己取消之後，才收到綠界的付款成功
   *   started    收到付款時，場次已經開始了
   *   taken      付款時已經過了期限，時段被別人訂走或暫停開放了
   * 不是待退款是 null
   */
  late_reason: 'cancelled' | 'started' | 'taken' | null
  /**
   * 預約已失效，但有一筆被導回過（綠界說付款成功）、還沒結果、還沒查完 2 次的付款：
   * 錢可能已經扣了，排程還在向綠界確認。付款結果頁、明細、取消頁用它顯示「付款結果確認中」（11/29，shared/utils/latePayment.ts）
   */
  late_payment_checking: boolean
  /** 最新的一筆退款；沒有退款是 null */
  refund: RefundInfo | null
}

/** 一筆退款（預約明細、退款結果、退款收據用）。帳號只有遮罩後的 */
export interface RefundInfo {
  status: RefundStatus
  amount: number
  bank_code: string
  bank_name: string
  account_masked: string
  /** 退款收據編號；轉帳成功才有 */
  receipt_no: string | null
  succeeded_at: string | null
  /** invalid_account 帳號有誤、not_transferred 沒轉出去、retry_limit 重轉 3 次都失敗 */
  failure_reason: string | null
  customer_name: string
  created_at: string
}

/**
 * POST /api/bookings/{id}/cancel、/refunds 的回應。
 * status 是送出後的預約狀態；refund 是這次退款轉帳的結果（待付款的取消沒有退款，是 null）
 */
export interface CancelResult {
  status: 'cancelled' | 'cancelling'
  refund: 'succeeded' | 'failed' | 'confirming' | null
}

/** GET /api/banks 的一筆：銀行代號、名稱、帳號可能的位數 */
export interface Bank {
  code: string
  name: string
  account_lengths: number[]
}

/** 我的預約列表的一筆（GET /api/bookings） */
export interface BookingListItem {
  id: number
  venue: { id: number, name: string, type: string }
  date: string
  start_hour: number
  hours: number
  amount: number
  /** 畫面上的狀態：過了付款期限的待付款是 expired，已付款且場次結束是 done */
  status: BookingStatus
  /** 付款期限；只有待付款有意義 */
  expires_at: string
  /** 還能不能進綠界付款：待付款，而且送出未滿 13 分鐘 */
  can_pay: boolean
  /** 取消中、最新一筆退款失敗時的原因（invalid_account、retry_limit），列表上提醒顧客修改帳戶；其他是 null */
  refund_failure: string | null
  /** 跟預約明細的 late_payment_checking 一樣：已失效、付款結果還在向綠界確認，列表上提醒顧客 */
  late_payment_checking: boolean
}

/** GET /api/bookings：我的預約。section 分「正在進行」「已完成」，一頁 20 筆 */
export interface BookingList {
  section: 'active' | 'done'
  items: BookingListItem[]
  /** 這一區、套用篩選後共幾筆 */
  total: number
  page: number
  page_size: number
  /** 兩區各有幾筆（不看篩選），分頁標籤上的數字 */
  counts: { active: number, done: number }
  /** 這一區裡出現過的場地，場地篩選的選項 */
  venues: { id: number, name: string }[]
  /** 這一區裡有預約的月份（YYYY-MM，由新到舊），月份篩選的選項 */
  months: string[]
}

/** POST /api/bookings/{id}/payments：要送去綠界的表單。前端建一個隱藏的表單自動送出 */
export interface PaymentForm {
  action: string
  fields: Record<string, string>
}
