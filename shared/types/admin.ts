// 管理後台的 API 格式（04 API 表 D1～D5、E3）。目前只有查詢；新增、修改、停權等動作還沒做。
import type { BookingStatus, RefundStatus } from './status'

/** GET /api/admin/bookings?date=：預約總覽，一天所有場地的時間軸 */
export interface AdminOverview {
  date: string
  venues: { id: number, name: string, open_hour: number, close_hour: number }[]
  bookings: {
    id: number
    venue_id: number
    start_hour: number
    hours: number
    status: Extract<BookingStatus, 'pending' | 'payment_confirming' | 'paid' | 'cancelling'>
    /** 遮罩後的顧客姓名；帳號已刪除是「已刪除帳號」 */
    customer: string
    /** 付款期限；只有待付款有意義 */
    expires_at: string
  }[]
  closures: { id: number, venue_id: number, start_hour: number, end_hour: number, reason: string }[]
  kpi: { paid_count: number, pending_count: number, usage_pct: number }
}

/** GET /api/admin/venues：場地設定（含停用的）與之後的暫停開放 */
export interface AdminVenues {
  venues: {
    id: number
    name: string
    type: string
    capacity: number
    price_per_hour: number
    open_hour: number
    close_hour: number
    equipment: string
    notes: string
    photo_urls: string[]
    is_active: boolean
  }[]
  closures: { id: number, venue_id: number, date: string, start_hour: number, end_hour: number, reason: string }[]
}

/**
 * 付款記錄上的狀態：anomaly 是綠界通知的金額跟資料庫對不上；
 * confirm_timeout 是付款確認中查了 3 次都沒付款、預約已失效（綠界前後不一致，要標紅讓管理者知道，E1-Q4）；
 * late_checking、late_unconfirmed 是預約先失效、才被導回的付款：還在向綠界確認／查了 2 次都沒查到付款（11/29，shared/utils/latePayment.ts）
 */
export type AdminPaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded' | 'anomaly' | 'confirm_timeout' | 'late_checking' | 'late_unconfirmed'

/** GET /api/admin/payments?month=&status=&q= */
export interface AdminPayments {
  month: string
  kpi: { received: number, count: number, anomalies: number }
  items: {
    /** 列表用的唯一鍵（付款和異常通知來自不同資料表） */
    key: string
    /** 付款時間；還沒付款是建立時間 */
    time: string
    receipt_no: string | null
    customer: string
    /** 帳號已刪除時，另外顯示收據上的姓名（遮罩） */
    receipt_name: string | null
    venue: string
    date: string
    start_hour: number
    hours: number
    merchant_trade_no: string
    amount: number
    /** 異常時：資料庫裡這筆預約的金額 */
    expected_amount: number | null
    status: AdminPaymentStatus
  }[]
}

/** GET /api/admin/refunds?month=&status= */
export interface AdminRefunds {
  month: string
  items: {
    id: number
    created_at: string
    customer: string
    payment_receipt_no: string | null
    refund_receipt_no: string | null
    bank: string
    account_masked: string
    amount: number
    status: RefundStatus
    failure_reason: string | null
    /** 確認中超過 30 分鐘，要管理者處理 */
    stale: boolean
  }[]
}

export type AdminUserState = 'normal' | 'suspended' | 'banned' | 'deleting' | 'deleted'

/** GET /api/admin/users?q= */
export interface AdminUsers {
  items: {
    id: number
    /** 遮罩後的姓名、電話；已刪除的帳號是空字串 */
    name: string
    phone: string
    role: 'customer' | 'admin'
    unpaid_count: number
    state: AdminUserState
    /** 刪除申請中：預計刪除日；已刪除：刪除日 */
    deletion_date: string | null
  }[]
}

/** GET /api/admin/users/{id}：一位會員的完整資料 */
export interface AdminUserDetail {
  id: number
  name: string
  phone: string
  role: 'customer' | 'admin'
  state: AdminUserState
  joined_at: string
  booking_count: number
  unpaid_count: number
  banned_until: string | null
  suspended_at: string | null
  suspend_reason: string | null
  is_line_friend: boolean
}

/** GET /api/admin/announcements */
export interface AdminAnnouncements {
  items: {
    id: number
    title: string
    content: string
    starts_at: string
    ends_at: string
    state: 'showing' | 'upcoming' | 'ended'
  }[]
}

/** GET /api/admin/reports?period=day&date= 或 ?period=month&month= */
export interface AdminReport {
  period: 'day' | 'month'
  /** 2026-11-14 或 2026-11 */
  value: string
  received: number
  /** 只算轉帳成功的退款 */
  refunded: number
  /** 處理中、確認中的退款 */
  refunding: number
  net: number
  venues: { id: number, name: string, paid_hours: number, open_hours: number, usage_pct: number }[]
}

/** GET /api/admin/audit-logs?date=&admin_id=&action= */
export interface AdminAuditLogs {
  date: string
  items: { id: number, created_at: string, admin: string, action: string, target: string }[]
  admins: { id: number, name: string }[]
  actions: string[]
}
