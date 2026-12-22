// GET /api/me 回傳的格式（04 API 表 A1）。前端靠 state 判斷現在是哪一種人。

/** 已完成註冊的顧客或管理者 */
export interface Member {
  id: number
  name: string
  phone: string
  role: 'customer' | 'admin'
  is_line_friend: boolean
  /** 被停權時是停權原因；沒被停權是 null */
  suspended_reason: string | null
  /** 禁約中是到期時間（ISO 8601）；沒被禁約或已過期是 null */
  banned_until: string | null
  /** 禁約的原因：unpaid 同一個月未付款 3 次（1 個月）、cancel_limit 一天自己取消待付款第 5 次（3 天）；沒被禁約是 null */
  ban_reason: BanReason | null
}

export type BanReason = 'unpaid' | 'cancel_limit'

export type MeResponse =
  /** 訪客：沒登入 */
  | { state: 'guest' }
  /** 用 LINE 登入了，但還沒同意隱私權說明、填姓名電話；這時資料庫裡還沒有這個人的帳號 */
  | { state: 'onboarding', line_display_name: string }
  | ({ state: 'member' } & Member)

/** PUT /api/me/profile 的請求 */
export interface ProfileBody {
  /** 第一次登入時要帶 true，表示同意隱私權說明；之後修改資料不用帶 */
  agree?: boolean
  name: string
  phone: string
}

/** 刪除帳號前要先處理的項目的狀態（account_open_items，最新版在 migration 028） */
export type OpenItemState = 'pending' | 'payment_confirming' | 'paid' | 'refund_pending' | 'refund_processing' | 'refund_confirming' | 'refund_failed'

/** 刪除帳號前要先處理的一筆預約或退款 */
export interface AccountOpenItem {
  booking_id: number
  venue_name: string
  /** 場次日期 'YYYY-MM-DD' */
  date: string
  start_hour: number
  state: OpenItemState
}

/** GET /api/me/deletion：現在能不能刪除帳號；items 是空的才可以 */
export interface DeletionCheck {
  items: AccountOpenItem[]
}

/** DELETE /api/me 成功：預定刪除的台灣日期 'YYYY-MM-DD' */
export interface DeletionRequested {
  deletion_date: string
}
