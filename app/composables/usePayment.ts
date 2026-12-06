// 前往綠界付款（循序圖 2）。綠界規定付款頁要由「瀏覽器送出表單」導過去，不能用網址直接跳，
// 所以向後端要到表單欄位後，在畫面上建一個看不見的表單，自動送出。
import type { PaymentForm } from '#shared/types/booking'
import { useEventListener } from '@vueuse/core'

/** 後端回的錯誤代碼 → 給顧客看的說明 */
const MESSAGES: Record<string, string> = {
  PAYMENT_WINDOW_CLOSED: '這筆預約快到付款期限了，不能再進入付款頁。請重新預約。',
  INVALID_STATE: '這筆預約現在不能付款，可能已經付過或已經失效。',
  NOT_FOUND: '找不到這筆預約。',
  UNAUTHENTICATED: '登入已經過期，請重新登入。',
}

/**
 * onRestore：顧客到了綠界又按「上一頁」回來時要做的事（例如重新查預約）。
 * 瀏覽器可能把離開前的頁面原封不動拿出來（往返快取），按鈕會停在「前往付款中…」，
 * 所以回來時先把付款中的狀態清掉，再交給頁面處理。
 */
export function usePayment(options: { onRestore?: () => void } = {}) {
  const paying = ref(false)
  const payError = ref<string | null>(null)

  /** 表單送出了（瀏覽器正在前往綠界）回 'submitted'；失敗回 'failed'，原因在 payError */
  async function goPay(bookingId: number): Promise<'submitted' | 'failed'> {
    if (paying.value) return 'failed'
    paying.value = true
    payError.value = null
    try {
      const form = await $fetch<PaymentForm>(`/api/bookings/${bookingId}/payments`, { method: 'POST' })
      submitForm(form)
      // 表單送出後瀏覽器正在換頁，paying 保持 true，按鈕不會被再按一次
      return 'submitted'
    }
    catch (e: unknown) {
      const code = (e as { data?: { data?: { code?: string } } }).data?.data?.code
      payError.value = (code && MESSAGES[code]) || '沒辦法前往付款，請稍後再試一次。'
      paying.value = false
      return 'failed'
    }
  }

  // persisted：這一頁是從往返快取拿出來的，不是重新載入
  useEventListener('pageshow', (e: PageTransitionEvent) => {
    if (!e.persisted) return
    paying.value = false
    options.onRestore?.()
  })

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
