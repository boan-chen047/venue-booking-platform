// 前往綠界付款（循序圖 2）。綠界規定付款頁要由「瀏覽器送出表單」導過去，不能用網址直接跳，
// 所以向後端要到表單欄位後，在畫面上建一個看不見的表單，自動送出。
import type { PaymentForm } from '#shared/types/booking'

/** 後端回的錯誤代碼 → 給顧客看的說明 */
const MESSAGES: Record<string, string> = {
  PAYMENT_WINDOW_CLOSED: '這筆預約快到付款期限了，不能再進入付款頁。請重新預約。',
  INVALID_STATE: '這筆預約現在不能付款，可能已經付過或已經失效。',
  NOT_FOUND: '找不到這筆預約。',
  UNAUTHENTICATED: '登入已經過期，請重新登入。',
}

export function usePayment() {
  const paying = ref(false)
  const payError = ref<string | null>(null)

  /** 成功的話瀏覽器會離開這個網站到綠界，這個函式不會回來；失敗才會回 false，原因在 payError */
  async function goPay(bookingId: number): Promise<false> {
    if (paying.value) return false
    paying.value = true
    payError.value = null
    try {
      const form = await $fetch<PaymentForm>(`/api/bookings/${bookingId}/payments`, { method: 'POST' })
      submitForm(form)
      // 表單送出後瀏覽器正在換頁，paying 保持 true，按鈕不會被再按一次
      return false
    }
    catch (e: unknown) {
      const code = (e as { data?: { data?: { code?: string } } }).data?.data?.code
      payError.value = (code && MESSAGES[code]) || '沒辦法前往付款，請稍後再試一次。'
      paying.value = false
      return false
    }
  }

  return { paying, payError, goPay }
}

function submitForm({ action, fields }: PaymentForm) {
  const form = document.createElement('form')
  form.method = 'POST'
  form.action = action
  form.style.display = 'none'
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement('input')
    input.type = 'hidden'
    input.name = name
    input.value = value
    form.appendChild(input)
  }
  document.body.appendChild(form)
  form.submit()
}
