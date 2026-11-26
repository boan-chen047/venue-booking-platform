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
