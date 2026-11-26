// 讀一筆預約明細（GET /api/bookings/{id}），預約明細頁和付款結果頁共用。
import type { BookingDetail } from '#shared/types/booking'
import { formatHour, formatSlotDate } from '#shared/utils/slot'

/**
 * 預約明細的快取名稱。明細、取消、退款結果、收據這幾頁讀的是同一份資料（同一個名稱），
 * 在這幾頁之間換頁時，新的頁面會直接沿用舊頁面已經讀好的資料，不會重新讀。
 * 所以改了預約狀態（例如取消）之後，要先用 refreshNuxtData(bookingKey(id)) 重新讀一次再換頁（11/27 BDD 發現）。
 */
export const bookingKey = (id: number) => `booking-${id}`

export async function useBooking(id: number) {
  // useFetch 在伺服器端算畫面時會自動帶上瀏覽器的 Cookie
  const { data: booking, error, refresh } = await useFetch<BookingDetail>(`/api/bookings/${id}`, { key: bookingKey(id) })
  return { booking, error, refresh }
}

/** 「11/20（五）15:00–17:00（2 小時）」 */
export function bookingSlotText(b: Pick<BookingDetail, 'date' | 'start_hour' | 'hours'>): string {
  return `${formatSlotDate(b.date)} ${formatHour(b.start_hour)}–${formatHour(b.start_hour + b.hours)}（${b.hours} 小時）`
}

/** 綠界回傳的付款方式代碼 → 中文。沒列到的就顯示原本的代碼 */
export function paymentTypeText(type: string | null): string {
  if (!type) return '—'
  if (type.startsWith('Credit')) return '信用卡'
  if (type.startsWith('WebATM')) return '網路 ATM'
  if (type.startsWith('ATM')) return 'ATM 轉帳'
  return type
}

/** 退款失敗的原因（refunds.failure_reason）→ 給顧客看的一句話 */
export function refundFailureText(reason: string | null): string {
  if (reason === 'invalid_account') return '銀行回覆帳號有誤'
  if (reason === 'retry_limit') return '重新轉帳 3 次都沒有成功'
  return '轉帳沒有成功'
}

/** 待退款的原因（預約明細的 late_reason）→ 給顧客看的一句話（審查報告 L1，11/26） */
export function lateReasonText(reason: 'cancelled' | 'started' | 'taken' | null): string {
  if (reason === 'cancelled') return '你取消這筆預約之後，才收到綠界的付款通知，所以預約不會恢復'
  if (reason === 'started') return '收到付款時，這個場次已經開始了'
  return '付款時已經過了期限，這個時段已經被別人訂走或暫停開放'
}

/** 「2026/11/13 15:02」台北時間 */
export function dateTimeText(iso: string): string {
  return new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}
