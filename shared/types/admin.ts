// 管理後台的 API 格式（04 API 表 D1～D5、E3）。11/30 起場地設定、暫停開放可以修改（migration 017），其他還只有查詢。
import type { BookingStatus, RefundStatus } from './status'

/** GET /api/admin/bookings?date=：預約總覽，一天所有場地的時間軸 */
export interface AdminOverview {
  date: string
  /** 所有啟用的場地（場地下拉用） */
  venues: { id: number, name: string, open_hour: number, close_hour: number }[]
  /** 選了哪個場地；null 是全部場地（12/16 畫面一：時間軸、上面三個數字、清單都跟著它） */
  venue_id: number | null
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
    /** 還占著時段、畫在時間軸上；晚到付款轉成的取消中沒占時段，只出現在清單 */
    holds_slots: boolean
    /** 符合網址上的顧客姓名關鍵字（沒打關鍵字一律 true）；清單用它篩（12/22） */
    keyword_hit: boolean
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

/** POST /api/admin/venues 的內容；價格、開放時間沒帶就用預設（每小時 300、09:00～21:00） */
export interface AdminVenueCreate {
  name: string
  type: string
  capacity: number
  price_per_hour?: number
  open_hour?: number
  close_hour?: number
  equipment?: string
  notes?: string
}

/** PATCH /api/admin/venues/{id} 的內容：只帶要改的欄位 */
export type AdminVenuePatch = Partial<AdminVenueCreate & { is_active: boolean }>

/** POST /api/admin/venues/{id}/closures 的內容；end_hour 不含（13～15 表示 13:00–15:00） */
export interface AdminClosureCreate {
  date: string
  start_hour: number
  end_hour: number
  reason: string
}

/**
 * 409 BOOKING_CONFLICT 時，錯誤的 data.conflicts：擋住這個動作的預約（D1-Q1、Q3）。
 * 待付款的 hold_expires_at 是保留最晚到幾點；其他狀態是 null
 */
export interface AdminBookingConflict {
  booking_id: number
  /** 遮罩後的顧客姓名 */
  customer: string
  venue_name: string
  date: string
  start_hour: number
  hours: number
  status: Extract<BookingStatus, 'pending' | 'payment_confirming' | 'paid' | 'cancelling'>
  hold_expires_at: string | null
}

/**
 * 付款記錄上的狀態：anomaly 是綠界通知的金額跟資料庫對不上；
 * confirm_timeout 是付款確認中查了 3 次都沒付款、預約已失效（綠界前後不一致，要標紅讓管理者知道，E1-Q4）；
 * late_checking、late_unconfirmed 是預約先失效、才被導回的付款：還在向綠界確認／查了 2 次都沒查到付款（11/29，shared/utils/latePayment.ts）
 */
/**
 * 付款記錄的狀態。12/07 ACID 檢查加上：
 *   anomaly          金額不符（標紅；12/08 起只標示，不做核實退款流程）
 *   mismatch_refund  金額不符、已核實，等顧客填帳戶退回實收金額（12/08 起後台不做核實，暫時不會出現）
 *   duplicate        重複付款（同一預約第二筆也付成功），等顧客填帳戶退款
 *   unresolved       對帳 24 小時還是不知道有沒有付（被導回過卻查不到、或綠界一直回不認得的代碼），要人工對帳（標紅）
 *   abandoned        放棄付款：開了付款頁沒付、預約已經不等這筆了（12/22，shared/utils/latePayment.ts 的 isAbandonedPayment）
 */
export type AdminPaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded' | 'anomaly' | 'confirm_timeout' | 'late_checking' | 'late_unconfirmed'
  | 'mismatch_refund' | 'duplicate' | 'unresolved' | 'abandoned'

/** GET /api/admin/payments?month=&status=&q= */
export interface AdminPayments {
  /** 查的期間（年月日分開查，12/10）；用收據編號查時不看期間 */
  period: import('#shared/utils/period').Period
  /** 這次是用收據編號查的：不分年月日、KPI 照期間算 */
  by_receipt: boolean
  /** 符合的超過 1000 筆，只列最新的 1000 筆 */
  truncated: boolean
  kpi: { received: number, count: number, anomalies: number }
  items: {
    /** 列表用的唯一鍵 */
    key: string
    /** 付款編號（後台「重新查詢」用） */
    payment_id: number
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
    /** 金額不符時：資料庫裡這筆預約的金額（amount 是綠界實際收到的） */
    expected_amount: number | null
    /** 金額不符時綠界實收的金額；null 是實收不明（綠界給的金額不是正數） */
    received_amount: number | null
    /** 綠界的交易編號；還沒有就是 null */
    ecpay_trade_no: string | null
    /** 付款方式（「信用卡」）；還沒付款是 null */
    method: string | null
    status: AdminPaymentStatus
  }[]
}

/** GET /api/admin/refunds?y=&m=&d=&status=&q= */
export interface AdminRefunds {
  /** 查的期間（年月日分開查，12/16 起付款記錄、退款記錄共用） */
  period: import('#shared/utils/period').Period
  /** 打的是收據編號：不看期間，直接找那張 */
  by_receipt: boolean
  /** 超過 1000 筆，只列前 1000 筆 */
  truncated: boolean
  items: {
    id: number
    /** 退款成功的是轉帳成功的時間，其他是申請時間（期間也是照這個時間分） */
    time: string
    /** 申請時間 */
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
  /** 「要處理」分頁（12/08）：不分月份，最舊的在最上面 */
  todo: AdminRefundTodo[]
}

/**
 * 退款記錄「要處理」的一筆（12/08，第 10 週情境與畫面確認）：
 *   failed     退款失敗（帳號有誤、重轉 3 次都沒成功），等顧客修改帳戶
 *   pending    待退款：付款晚到預約沒成立、或重複付款，顧客還沒填退款帳戶
 *   stale      確認中超過 30 分鐘，銀行一直沒回，要管理者按「重新查詢」（標紅）
 *   mismatch   金額不符：綠界收到的金額跟資料庫不一樣，只標示、不做核實退款（標紅，12/08 決定）
 */
export interface AdminRefundTodo {
  /** 列表的 key：r＋退款編號、b＋預約編號（待退款）、p＋付款編號（重複付款）、m＋付款編號（金額不符） */
  key: string
  kind: 'failed' | 'pending' | 'stale' | 'mismatch'
  /** 退款編號；還沒有退款記錄的（待退款、金額不符）是 null */
  refund_id: number | null
  /** 退款的申請時間；待退款是付款入帳時間；金額不符是發現的時間 */
  time: string
  customer: string
  /** 要退（或綠界實收）的金額；金額不符而且實收不明的是 null */
  amount: number | null
  /** 金額不符時資料庫的金額，其他是 null */
  expected_amount: number | null
  /** 補充說明，例如「帳號有誤，等顧客修改」「重複付款，還沒填退款帳戶」 */
  note: string
}

export type AdminUserState = 'normal' | 'suspended' | 'banned' | 'deleting' | 'deleted'

/** GET /api/admin/users?y=&m=&d=&state=&q= */
export interface AdminUsers {
  /** 查的加入期間；null 是全部（會員管理預設看全部，12/22） */
  period: import('#shared/utils/period').Period | null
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
  /** 禁約的原因（禁約中才有）：unpaid 未付款 3 次、cancel_limit 一天取消太多次 */
  ban_reason: 'unpaid' | 'cancel_limit' | null
  suspended_at: string | null
  suspend_reason: string | null
  /** 停權的操作人（操作紀錄裡最近一次停權的管理者）；停權中才有 */
  suspended_by: string | null
  /** 刪除申請中：預定刪除的台灣日期；已刪除：刪除的時間；其他是 null */
  deletion_date: string | null
  /** 刪除申請中、已經過了預定刪除日，但還有退款沒完成，個資還沒清（A2 規則 4） */
  deletion_on_hold: boolean
  is_line_friend: boolean
  records: AdminUserRecords
}

/** 會員資料的預約、付款、退款明細（D4 規則 1，12/23）。新的在前，各最多 50 筆；total 是全部幾筆 */
export interface AdminUserRecords {
  bookings: { total: number, items: AdminUserBooking[] }
  payments: { total: number, items: AdminUserPayment[] }
  refunds: { total: number, items: AdminUserRefund[] }
}
interface AdminUserSlot { venue: string, date: string, start_hour: number, hours: number }
export interface AdminUserBooking extends AdminUserSlot {
  id: number
  /** 送出時間 */
  time: string
  amount: number
  status: BookingStatus
}
export interface AdminUserPayment extends AdminUserSlot {
  id: number
  /** 付款時間；還沒付款是建立時間 */
  time: string
  receipt_no: string | null
  /** 綠界實際收到的金額；沒有就是要付的金額 */
  amount: number
  status: AdminPaymentStatus
}
export interface AdminUserRefund extends AdminUserSlot {
  id: number
  /** 退款成功的是轉帳成功的時間，其他是申請時間 */
  time: string
  refund_receipt_no: string | null
  bank: string
  account_masked: string
  amount: number
  status: RefundStatus
}

/** GET /api/admin/announcements：還沒結束的照首頁順序在前，已結束的在後 */
export interface AdminAnnouncements {
  items: {
    id: number
    /** 跑馬燈顯示的內容 */
    title: string
    /** 備註，只有後台看得到（資料庫的 content） */
    note: string
    starts_at: string
    ends_at: string
    /** 顯示期間的台灣日期和時間（HH:MM），修改表單用；結束是最後顯示的那一分鐘（12/22 起到分） */
    start_date: string
    start_time: string
    end_date: string
    end_time: string
    state: 'showing' | 'upcoming' | 'ended'
  }[]
}

/** 報表看哪一種期間：一天、一個月、一年（12/22 起可以看整年） */
export type ReportPeriodKind = 'day' | 'month' | 'year'

/** GET /api/admin/reports?y=&m=&d=：營收與使用率、圖表（12/22 起用後台共用的年月日；舊的 ?period=day&date=、?month= 照樣可以用） */
export interface AdminReport {
  period: ReportPeriodKind
  /** 2026-11-14、2026-11 或 2026 */
  value: string
  received: number
  /** 只算轉帳成功的退款 */
  refunded: number
  /** 處理中、確認中的退款 */
  refunding: number
  net: number
  /** 上一期（前一天、上個月、去年），算漲跌用 */
  previous: { value: string, received: number, refunded: number, net: number }
  /** 趨勢：一年是每月、一個月是每天、一天是每小時 */
  trend: { key: string, label: string, received: number, refunded: number }[]
  /** 熱門時段：cells[星期一到日][第幾個小時] 是已付款場次佔了幾小時，hours 是那幾個小時（場地開放的時間） */
  heatmap: { hours: number[], cells: number[][] }
  /** revenue：這段期間這個場地收到的錢（照入帳時間） */
  venues: { id: number, name: string, paid_hours: number, open_hours: number, usage_pct: number, revenue: number }[]
  /** 這段期間送出的預約後來怎麼了：付款成功（其中幾筆後來取消退款）、沒付款（逾時、取消）、還在等付款 */
  funnel: { submitted: number, paid: number, cancelled_after_paid: number, unpaid: number, waiting: number }
  /** 新加入的會員；有付款的顧客，其中以前就付過款的（回頭客） */
  customers: { new_members: number, paying: number, returning: number }
  /** 算出這份報表的時間（畫面每 30 秒重新讀一次，顯示「最後更新」） */
  updated_at: string
}

/** GET /api/admin/audit-logs?y=&m=&d=&admin_id=&action=&q=：操作紀錄（E3） */
export interface AdminAuditLogs {
  /** 查詢的期間（年月日，12/22 改用後台共用的查詢列） */
  period: import('#shared/utils/period').Period
  /** 這段期間超過一次查的上限，更舊的沒有列（關鍵字也找不到） */
  truncated: boolean
  items: {
    id: number
    created_at: string
    /** 操作人的姓名（管理者不遮罩，才分得出是哪一位） */
    admin: string
    /** 操作類型代碼（venue.update_price…），畫面用 shared/utils/auditText.ts 換成中文 */
    action: string
    /** 對象：場地名稱、暫停開放的「場地 日期 時段」；找不到就是「類型 #編號」 */
    target: string
    /** 修改前、修改後的值（新增時修改前是 null、刪除時修改後是 null） */
    before: Record<string, unknown> | null
    after: Record<string, unknown> | null
  }[]
  /** 操作人選單：有管理者身分的人，和這段期間出現過的操作人 */
  admins: { id: number, name: string }[]
  /** 類型選單：所有操作類型（不只這段期間出現過的） */
  actions: string[]
}

/** GET /api/admin/exports?month=：排程紀錄（E4 資料備份，後台第 9 頁） */
export interface AdminExports {
  month: string
  items: {
    id: number
    /** daily 每日備份、monthly 月報表 */
    kind: 'daily' | 'monthly'
    /** 每日是 YYYY-MM-DD（備份哪一天的資料），月報表是 YYYY-MM */
    period: string
    file_name: string | null
    /** 在 Google Drive 開啟的網址；失敗、開發模式的假 Drive 是 null */
    drive_url: string | null
    /** 每日：備份了幾筆預約／付款／退款；月報表：幾個場地 */
    row_count: number | null
    status: 'success' | 'failed'
    /** 失敗的原因（儲存空間已滿、授權失效…） */
    error: string | null
    updated_at: string
  }[]
}

/** GET /api/admin/reminders?month=：推播失敗的 LINE 提醒（E2，排程紀錄頁） */
export interface AdminReminders {
  items: {
    id: number
    /** 遮罩後的顧客姓名 */
    customer: string
    venue_name: string
    date: string
    start_hour: number
    hours: number
    /** 推了幾次（含第一次），最多 4 次 */
    attempts: number
    error: string | null
    updated_at: string
  }[]
}
