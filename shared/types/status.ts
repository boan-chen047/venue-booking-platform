// 後端傳給前端的狀態代碼。中文和顏色由 app/components/StatusChip.vue 決定（04 第六章（三））。

/**
 * 場地卡片上某個時段的狀態（GET /api/venues）。
 * outside：選的時段不在這個場地的開放時間內（11/30，各場地開放時間可以不同後才會發生）
 */
export type SlotStatus = 'free' | 'held' | 'mine' | 'booked' | 'closed' | 'outside'

/** 預約狀態（bookings.status）；done 是「已付款且場次結束」，由時間算出來，不是資料庫狀態 */
export type BookingStatus = 'pending' | 'payment_confirming' | 'paid' | 'cancelling' | 'cancelled' | 'expired' | 'refund_pending' | 'done'

/** 退款狀態（refunds.status） */
export type RefundStatus = 'processing' | 'confirming' | 'succeeded' | 'failed'

export type StatusCode = SlotStatus | BookingStatus | RefundStatus
