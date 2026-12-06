// 讀一筆預約明細（GET /api/bookings/{id}），預約明細頁和付款結果頁共用。
import type { BookingDetail, RefundInfo } from '#shared/types/booking'
import { formatHour, formatSlotDate } from '#shared/utils/slot'

/**
 * 預約明細的快取名稱。明細、取消、退款結果、收據、付款結果這幾頁讀的是同一份資料（同一個名稱）。
 * 改了預約狀態（例如取消）之後，換頁前還是先用 refreshNuxtData(bookingKey(id)) 重新讀一次，下一頁一出現就是新的（11/27 BDD 發現）。
 */
export const bookingKey = (id: number) => `booking-${id}`

export async function useBooking(id: number) {
  // useFetch 在伺服器端算畫面時會自動帶上瀏覽器的 Cookie。
  // 站內換頁時，Nuxt 先建立新頁、再卸載舊頁；舊頁已經讀好同一個名稱的資料，新頁就直接沿用、不會自己重讀。
  // 預約狀態會在背景改變（綠界通知補到、排程查到已付款），沿用上一頁的資料會看到舊狀態，
  // 例如付款結果頁停止更新後才入帳，點「預約明細」還顯示確認中、找不到「填寫退款帳戶」。
  // 所以：在瀏覽器裡站內換頁進來、而且已經有上一頁留下的資料時，明確重讀一次再顯示。
  // 伺服器剛算好、瀏覽器接手的那一次（isHydrating）照用伺服器送來的；沒有舊資料的，useFetch 本來就會去讀，不重複發請求
  const nuxtApp = useNuxtApp()
  const reuse = import.meta.client && !nuxtApp.isHydrating && useNuxtData(bookingKey(id)).data.value != null
  const { data: booking, error, refresh } = await useFetch<BookingDetail>(`/api/bookings/${id}`, { key: bookingKey(id) })
  if (reuse) await refresh()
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
  return '付款時已經過了期限，這個時段已經被別人訂走、暫停開放，或場地已停用、調整了開放時間'
}

/** 「2026/11/13 15:02」台北時間 */
export function dateTimeText(iso: string): string {
  return new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}

/**
 * 退款失敗後的下一句：錢在哪、時段在不在（12/07 審查）。
 * 只有「顧客取消已付款的預約」退款成功前時段還保留著；晚到付款、預約沒成立的本來就沒有時段，不提時段
 */
export function refundFailureNext(reason: RefundInfo['reason'] | undefined): string {
  return reason === 'customer_cancel'
    ? '錢還在場館，時段也還保留著，修改帳戶後會重新退款。'
    : '錢還在場館，修改帳戶後會重新退款。'
}

/** 取消中（退款還沒成功）的說明：顧客取消的，退款成功後才釋放時段；晚到付款的沒有時段，只說退款處理中 */
export function cancellingText(reason: RefundInfo['reason'] | undefined): string {
  return reason === 'customer_cancel' || reason === undefined
    ? '取消處理中，退款成功後時段才會釋放。'
    : '退款處理中，退款成功後會產生退款收據。'
}
