// 預約明細與付款的 API 格式（04 API 表 B3、C1）。前端和後端共用。
import type { BookingStatus } from './status'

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
}

/** POST /api/bookings/{id}/payments：要送去綠界的表單。前端建一個隱藏的表單自動送出 */
export interface PaymentForm {
  action: string
  fields: Record<string, string>
}
