// GET /api/venues、GET /api/announcements 回傳的格式（04 第六章（三））。前端和後端共用這份型別。
import type { SlotStatus } from './status'
import type { OpenRange, Slot } from '../utils/slot'

export interface VenueCardData {
  id: number
  type: string // 場地類型，例如「羽球場」；後台設定的文字，前端不寫死
  name: string
  photo_url: string | null // 還沒上傳照片時是 null，畫球場線佔位圖
  price_per_hour: number
  capacity: number
  status: SlotStatus
  hold_expires_at: string | null // 只有 held、mine 有
}

export interface VenuesResponse {
  slot: Slot
  /** 所有啟用場地的開放時間（去掉重複的），首頁的開始時間選單只列至少一個場地有開的整點 */
  ranges: OpenRange[]
  types: string[]
  venues: VenueCardData[]
}

/** GET /api/venues/{id}：場地詳細頁 */
export interface VenueDetail {
  id: number
  type: string
  name: string
  capacity: number
  equipment: import('#shared/utils/equipment').EquipmentItem[] // 資料表存一段文字、一行一項（可以帶圖示代號，12/22）；後端拆好再給前端
  notes: string[]
  photo_urls: string[]
  price_per_hour: number
  open_hour: number
  close_hour: number
}

/** GET /api/venues/{id}/slots?date=：這天每個整點的狀態。過了截止、已經開始由前端依時間判斷 */
export interface DaySlots {
  date: string
  slots: { hour: number, status: SlotStatus, price: number, hold_expires_at: string | null }[]
}

/** POST /api/bookings 的請求與回應（04 API 表 B2） */
export interface CreateBookingBody {
  venue_id: number
  date: string
  start_hour: number
  hours: number
}
export interface CreateBookingResult {
  id: number
  amount: number // 金額由後端計算（B2），前端顯示的只是試算
  hold_expires_at: string
}

export interface Announcement {
  id: number
  text: string
}

/** GET /api/stats/today：首頁大標旁的「今日場況」（12/06 改版，都是資料庫算出來的真實數字） */
export interface TodayStats {
  date: string
  /** 今天還能預約的「場地 × 整點」數 */
  open_slots: number
  /** 登入的人自己今天已成立的預約筆數（已付款、付款確認中、已完成）；沒登入是 0 */
  booked_count: number
  /** 近 30 天已付款預約最集中的連續 3 小時；沒有預約是 null */
  peak: { start: number, end: number } | null
}

/** GET /api/venues 的查詢參數；都不帶就是「下一個還能預約的時段、全部類型」 */
export interface VenueQuery {
  date?: string
  hour?: number
  hours?: number
  type?: string // 空字串＝全部
  capacity?: number // 0＝不限
  available_only?: boolean
}
