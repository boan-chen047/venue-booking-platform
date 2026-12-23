<script setup lang="ts">
// 取消預約與退款帳戶（設計稿 docs/設計稿/取消與退款.html、功能清單 C2、C3）。
// 同一頁依預約的狀態有四種用途：
//   待付款            → 取消預約（不用退款，不用填帳戶）
//   已付款            → 取消並退款（看可退金額、填退款帳戶）
//   待退款            → 填退款帳戶（錢收了但預約沒成立）
//   取消中且退款失敗  → 修改退款帳戶重新申請
// 送出：前兩種打 POST /api/bookings/{id}/cancel，後兩種打 POST /api/bookings/{id}/refunds。
// 待付款的取消完回預約明細（已取消）；要退款的到退款結果頁看轉帳結果。
// 網址帶 ?rebook=1 是「取消並重新預約」（功能清單第 14 題，審查報告 L8）：送出第 13 分鐘起不能再進綠界的人，
// 取消這筆待付款（不算未付款次數），回到同一個場地、同一段時段的選時段畫面重訂。
// 今天第 5 次自己取消待付款會禁止預約 3 天（C2 規則 7，11/26），按下去之前先提醒。
import type { CancelResult } from '#shared/types/booking'

definePageMeta({ middleware: 'member' })

const route = useRoute()
const id = Number(route.params.id)
const rebook = computed(() => route.query.rebook === '1' && mode.value === 'pending')
const { booking, error } = await useBooking(id)
if (error.value || !booking.value) throw createError(pageFailure(error.value, '找不到這筆預約'))

type Mode = 'pending' | 'paid' | 'refund' | 'retry' | 'none'
const mode = computed<Mode>(() => {
  const b = booking.value!
  if (b.status === 'pending' && b.can_cancel) return 'pending'
  if (b.status === 'paid' && b.can_cancel) return 'paid'
  if (b.status === 'refund_pending') return 'refund'
  if (b.status === 'cancelling' && b.refund?.status === 'failed') return 'retry'
  return 'none'
})

const TEXT: Record<Mode, { title: string, submit: string }> = {
  pending: { title: '取消預約', submit: '確認取消' },
  paid: { title: '取消並退款', submit: '確認取消並退款' },
  refund: { title: '填寫退款帳戶', submit: '送出退款帳戶' },
  retry: { title: '修改退款帳戶', submit: '重新申請退款' },
  none: { title: '取消預約', submit: '' },
}
// 麵包屑：這筆預約所在的列表（12/07，規則在 shared/utils/billing.ts 的 listPageOf）
const listPage = useListPage(booking)
const text = computed(() => (rebook.value ? { title: '取消並重新預約', submit: '確認取消並重新預約' } : TEXT[mode.value]))
useHead({ title: () => text.value.title })

const needsAccount = computed(() => mode.value === 'paid' || mode.value === 'refund' || mode.value === 'retry')
const accountValid = ref(false)
const account = ref<{ bank_code: string, account_no: string } | null>(null)

/** 後端回的錯誤代碼 → 給顧客看的說明（帳戶有誤的說明由後端給） */
const MESSAGES: Record<string, string> = {
  CANCEL_WINDOW_CLOSED: '開場前 15 分鐘內不能取消，這筆預約會照常保留。',
  INVALID_STATE: '這筆預約的狀態已經改變，請回預約明細看最新的狀態。',
  NOT_FOUND: '找不到這筆預約。',
  UNAUTHENTICATED: '登入已經過期，請重新登入。',
}
const sending = ref(false)
const sendError = ref<string | null>(null)
// 登入過期：畫面上的登入狀態改成訪客，錯誤下面放「重新登入」，登入完回到這一頁（12/03 檢查 R5-03）
const { auth, login, refresh: refreshMe } = useMe()
const loginExpired = ref(false)

async function submit() {
  if (sending.value || (needsAccount.value && !account.value)) return
  sending.value = true
  sendError.value = null
  loginExpired.value = false
  try {
    const url = mode.value === 'pending' || mode.value === 'paid' ? `/api/bookings/${id}/cancel` : `/api/bookings/${id}/refunds`
    const r = await $fetch<CancelResult>(url, { method: 'POST', body: needsAccount.value ? account.value : {} })
    // 換頁之前 sending 保持 true，按鈕不會被再按一次
    // 先決定下一頁，再重新讀資料：rebook 看的是「現在還是待付款」，重新讀之後就變成已取消了
    const b = booking.value!
    const next = r.refund
      ? `/my/bookings/${id}/refund`
      : rebook.value
        ? `/venues/${b.venue.id}/book?date=${b.date}&hour=${b.start_hour}&hours=${b.hours}`
        : `/my/bookings/${id}`
    // 下一頁（明細、退款結果）跟這頁共用同一份預約資料，不先重新讀，下一頁會顯示取消前的狀態（11/27 BDD 發現）
    // 會員狀態也重讀：第 5 次取消待付款會被禁約，頂端的提示要馬上出現（12/23 專案檢查）。讀不到就算了，取消已經成功
    await Promise.all([refreshNuxtData(bookingKey(id)), refreshMe().catch(() => {})])
    await navigateTo(next, { replace: true })
  }
  catch (e: unknown) {
    const data = (e as { data?: { data?: { code?: string, message?: string } } }).data?.data
    sendError.value = (data?.code === 'INVALID_BANK_ACCOUNT' && data.message) || (data?.code && MESSAGES[data.code]) || '沒辦法送出，請稍後再試一次。'
    if (data?.code === 'UNAUTHENTICATED') {
      auth.value = { state: 'guest' }
      loginExpired.value = true
    }
    sending.value = false
  }
}

/** 不能取消時，告訴顧客為什麼 */
const blockedReason = computed(() => {
  const b = booking.value!
  if (b.status === 'paid') return '開場前 15 分鐘內不能取消，這筆預約會照常保留。'
  if (b.status === 'cancelling') return `${cancellingText(b.refund?.reason)}不用再操作。`
  if (b.status === 'payment_confirming') return '正在等綠界通知付款結果，確認之後才能取消。'
  if (b.late_payment_checking) return '這筆預約已逾時，付款結果還在確認，請回預約明細查看。'
  return '這筆預約已經結束或已經取消，不用再取消。'
})

const refundNote = computed(() => (
  mode.value === 'paid' ? '開場前 15 分鐘以前取消，全額退款' : '已收到你的付款，全額退還'
))
</script>

<template>
  <main v-if="booking" class="mx-auto w-[min(760px,100%-32px)] pb-16">
    <PageHead
      :title="text.title"
      :description="`${booking.venue.name}・${bookingSlotText(booking)}`"
      :crumbs="crumbsWith(listPage, { label: '預約明細', to: `/my/bookings/${booking.id}` }, { label: text.title })"
    />

    <div v-if="mode === 'none'" class="grid gap-5">
      <NoticeBox tone="warn">{{ blockedReason }}</NoticeBox>
      <div><ActionButton kind="ghost" class="w-[132px]" :to="`/my/bookings/${booking.id}`">回預約明細</ActionButton></div>
    </div>

    <div v-else class="grid gap-5">
      <!-- 待付款：沒有付錢，取消不用退款 -->
      <AppPanel v-if="mode === 'pending'" v-reveal class="reveal" body="white">
        <p v-if="rebook">這筆預約已經不能再進入付款頁。取消後時段會馬上釋放，接著帶你回選時段畫面，重新預約同一段時間。</p>
        <p v-else>這筆預約還沒付款，取消後時段會馬上釋放給其他人。</p>
        <p class="mt-2 text-muted-foreground">自己取消待付款的預約不算未付款次數。</p>
      </AppPanel>

      <!-- 今天第 5 次自己取消待付款：先提醒會被禁止預約 3 天（C2 規則 7） -->
      <NoticeBox v-if="mode === 'pending' && booking.cancel_will_ban" tone="warn" role="alert">
        <b>這次取消後，會禁止預約 3 天。</b>你今天已經自己取消了 4 筆還沒付款的預約，同一天取消第 5 筆就會暫停預約 3 天；已付款的預約照常保留。
      </NoticeBox>

      <!-- 要退款的三種（已付款、待退款、退款失敗）才顯示可退金額和退款帳戶；
           原本寫 v-else，接在上面「第 5 次取消」的提醒後面，待付款也會顯示 -->
      <template v-if="needsAccount">
        <NoticeBox v-if="mode === 'retry'" tone="error">
          上一次退款沒有成功（{{ refundFailureText(booking.refund?.failure_reason ?? null) }}）。{{ refundFailureNext(booking.refund?.reason) }}
        </NoticeBox>

        <div v-reveal class="reveal flex items-center justify-between gap-3 rounded-lg border-[1.5px] border-free-bd bg-free-bg/20 px-5 py-[18px]">
          <div>
            <p class="font-bold">可退金額</p>
            <p class="text-[13px] text-muted-foreground">{{ refundNote }}</p>
          </div>
          <p class="text-[40px] font-extrabold tabular-nums leading-none text-success">${{ booking.amount.toLocaleString('en-US') }}</p>
        </div>

        <AppPanel v-reveal title="退款帳戶" class="reveal">
          <BankAccountFields v-model:valid="accountValid" v-model:account="account" />
        </AppPanel>
      </template>

      <NoticeBox v-if="sendError" tone="error" role="alert">
        {{ sendError }}
        <button v-if="loginExpired" type="button" class="ml-2 inline-flex min-h-11 cursor-pointer items-center font-bold text-primary underline" @click="login()">重新登入</button>
      </NoticeBox>

      <div v-reveal class="reveal flex flex-wrap justify-between gap-3">
        <ActionButton kind="ghost" :to="`/my/bookings/${booking.id}`">先不要</ActionButton>
        <!-- 要填帳戶的，欄位都對才能按；送出中不能再按（按兩次也只會建一筆退款，C4 R4） -->
        <ActionButton kind="danger" size="lg" :disabled="sending || (needsAccount && !accountValid)" @click="submit">
          {{ sending ? '送出中…' : text.submit }}
        </ActionButton>
      </div>
    </div>
  </main>
</template>
