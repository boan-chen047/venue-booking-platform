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
  /** 伺服器回應時的時間；畫面用它校正裝置時鐘，停在明細上跨過第 13 分鐘按鈕才會換（12/07 審查） */
  server_time: string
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
  /**
   * 為什麼退款（refunds.reason）：customer_cancel 顧客取消已付款的預約（退款成功前時段還保留給顧客）；
   * late_payment 晚到的付款、預約沒成立（本來就沒有保留時段）；venue_cancel 場館取消（刪除場地，還沒做）；
   * extra_payment 收了要退的款項（重複付款、金額不符，12/07），跟預約本身無關。
   * 退款失敗時的說明靠它分「時段還保留著」和不提時段（12/07 審查）
   */
  reason: 'customer_cancel' | 'late_payment' | 'venue_cancel' | 'extra_payment'
  customer_name: string
  created_at: string
  /** 確認中已經滿 30 分鐘、系統不再自動向銀行查詢（交給管理者）：退款頁不再每 3 秒詢問，改成請顧客稍後再看（12/17） */
  auto_check_stopped: boolean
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

/** 我的預約、付／退款列表的一筆（GET /api/bookings、GET /api/bookings/billing） */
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
  /** 最晚幾點前要按「前往付款」（送出後 13 分鐘）。頁面開著跨過這一刻要自己換按鈕（12/07 審查） */
  pay_before: string
  /** 已付款、開場前 15 分鐘以前：列表上直接放「取消預約」（12/23） */
  can_cancel: boolean
  /** 取消中、最新一筆退款失敗時的原因（invalid_account、retry_limit），列表上提醒顧客修改帳戶；其他是 null */
  refund_failure: string | null
  /** 跟預約明細的 late_payment_checking 一樣：已失效、付款結果還在向綠界確認，列表上提醒顧客 */
  late_payment_checking: boolean
  /**
   * 要退（或已退）多少錢（12/07 付／退款的退款區要顯示）：取消中、已取消且有退款的是最新一筆退款的金額；
   * 待退款還沒建退款記錄，會全額退，是預約金額；沒有退款的是 null
   */
  refund_amount: number | null
  /** 最新一筆退款已經成功（錢退完了）；已取消的預約靠這個分「退款完成」和「沒付款就取消」 */
  refund_done: boolean
  /** 退款成功的時間；退款區的紀錄照它由新到舊排（12/07 審查：原本照場次時間排） */
  refunded_at: string | null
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

/** GET /api/bookings/billing：付／退款頁（B4）。付款中、退款中和已經退完的紀錄，筆數很少，不分頁 */
export interface BillingList {
  /** 伺服器回應時的時間；畫面用它校正裝置時鐘，付款入口截止才跟後端一致（12/07 審查） */
  server_time: string
  /** 待付款、付款確認中、已失效但付款結果確認中 */
  pay: BookingListItem[]
  /** 待退款、取消中、已取消且退款成功（退完的紀錄，12/07） */
  refund: BookingListItem[]
  /** 收了要退的款項（重複付款、金額不符經管理者核實，12/07 ACID 檢查 F3）：放在退款區最上面 */
  extra: ExtraPaymentItem[]
}

/**
 * 收了要退的一筆款項（12/07 ACID 檢查 F3、F1）：
 *   duplicate        同一筆預約付了兩次（開了兩個綠界分頁），第二筆一定要退，原本的預約不受影響
 *   amount_mismatch  綠界收到的金額跟預約金額不一樣，管理者核實後退回綠界實際收到的金額
 * 以付款為單位（一筆預約可能同時有原本的退款和這種退款），網址 /my/extra/{payment_id}
 */
export interface ExtraPaymentItem {
  payment_id: number
  booking_id: number
  venue: { id: number, name: string, type: string }
  date: string
  start_hour: number
  hours: number
  reason: 'duplicate' | 'amount_mismatch'
  /** 要退（或已退）多少錢：綠界實際收到的金額 */
  amount: number
  /** 最新一筆退款；還沒填帳戶是 null */
  refund: { status: RefundStatus, failure_reason: string | null, succeeded_at: string | null } | null
}

/** GET /api/payments/{id}：一筆收了要退的款項的明細（退款頁用） */
export interface ExtraPaymentDetail extends ExtraPaymentItem {
  /** 綠界的付款時間（本站入帳的時間）與付款收據編號；金額不符的沒有開付款收據 */
  paid_at: string | null
  receipt_no: string | null
  /** 最新一筆退款的完整資料（退款帳戶遮罩、退款收據編號） */
  refund_info: RefundInfo | null
  /** 現在能不能填（或修改）退款帳戶：還沒退款，或最新一筆失敗、原因是帳號有誤或重轉 3 次都沒成功 */
  can_apply: boolean
  /** 伺服器時間（畫面校正時鐘用） */
  server_time: string
}

/** POST /api/bookings/{id}/payments：要送去綠界的表單。前端建一個隱藏的表單自動送出 */
export interface PaymentForm {
  action: string
  fields: Record<string, string>
}
