// 後端傳給前端的狀態代碼。中文和顏色由 app/components/StatusChip.vue 決定（04 第六章（三））。

/** 場地卡片上某個時段的狀態（GET /api/venues） */
export type SlotStatus = 'free' | 'held' | 'mine' | 'booked' | 'closed'

/** 預約狀態（bookings.status）；done 是「已付款且場次結束」，由時間算出來，不是資料庫狀態 */
export type BookingStatus = 'pending' | 'payment_confirming' | 'paid' | 'cancelling' | 'cancelled' | 'expired' | 'refund_pending' | 'done'

/** 退款狀態（refunds.status） */
export type RefundStatus = 'processing' | 'confirming' | 'succeeded' | 'failed'

export type StatusCode = SlotStatus | BookingStatus | RefundStatus
