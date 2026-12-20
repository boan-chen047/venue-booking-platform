<script setup lang="ts">
// 收了要退的款項：填退款帳戶、看退款進度與結果（12/07 ACID 檢查 F3、F1）。
//   重複付款      同一筆預約付了兩次（開了兩個綠界分頁各付一次），第二筆全額退款，原本的預約照常
//   付款金額不符  綠界收到的金額跟預約金額不一樣，管理者核實後退回實際收到的金額（12/08 起後台不做核實，暫時不會出現）
// 同一頁依狀態有三種樣子：
//   還沒退款、或退款失敗（帳號有誤、重轉 3 次都沒成功）→ 填（修改）退款帳戶
//   處理中、確認中 → 等待畫面，每 3 秒先請後端向銀行查一次（POST /api/payments/{id}/refund-check）再重新讀，最多 1 分鐘
//   確認中滿 30 分鐘 → 系統已經不再自動向銀行查，不再詢問、不轉圈，請顧客稍後再看（12/17，同退款結果頁）
//   退款成功       → 金額、退回帳戶、退款收據編號
// 跟預約的取消與退款頁（/my/bookings/{id}/cancel、refund）分開：那兩頁會改預約的狀態，這裡的退款不動預約。
import type { ExtraPaymentDetail } from '#shared/types/booking'
import { formatHour, formatSlotDate } from '#shared/utils/slot'
import { useIntervalFn } from '@vueuse/core'
import { Hourglass } from '@lucide/vue'

definePageMeta({ middleware: 'member' })

const id = Number(useRoute().params.id)
const { data: fetched, error, refresh } = await useFetch<ExtraPaymentDetail>(`/api/payments/${id}`, { key: `extra-payment-${id}` })
if (!fetched.value) throw createError({ statusCode: 404, statusMessage: '找不到這筆款項', fatal: true })
// 畫面用的資料：只在讀成功時換新（讀取失敗時保留上一份，上面提示「更新失敗」，同退款結果頁）
const p = shallowRef(fetched.value)
watch(fetched, (v) => { if (v) p.value = v })

const title = computed(() => (p.value.reason === 'duplicate' ? '重複付款退款' : '付款金額不符退款'))
useHead({ title })
const why = computed(() => (p.value.reason === 'duplicate'
  ? '這筆預約已經付過款、預約也成立了，這一筆是多付的（例如開了兩個付款頁面各付一次）。多付的這筆全額退款，原本的預約不受影響。'
  : '綠界收到的金額跟預約的金額不一樣，所以這筆付款沒有讓預約成立。場館已經核對過，會退回綠界實際收到的金額。'))
const refund = computed(() => p.value.refund_info)
const waiting = computed(() => refund.value?.status === 'processing' || refund.value?.status === 'confirming')
// 確認中滿 30 分鐘：後端不會再向銀行查，再問也是一樣的結果
const stopped = computed(() => !!refund.value?.auto_check_stopped)

// ── 填帳戶送出 ──
const accountValid = ref(false)
const account = ref<{ bank_code: string, account_no: string } | null>(null)
const sending = ref(false)
const sendError = ref<string | null>(null)
const MESSAGES: Record<string, string> = {
  INVALID_STATE: '這筆款項的退款狀態已經改變，請重新整理頁面看最新的狀態。',
  NOT_FOUND: '找不到這筆款項。',
  UNAUTHENTICATED: '登入已經過期，請重新登入。',
}
async function submit() {
  if (sending.value || !account.value) return
  sending.value = true
  sendError.value = null
  try {
    await $fetch(`/api/payments/${id}/refunds`, { method: 'POST', body: account.value })
    waited.value = 0
    await refresh({ dedupe: 'defer' })
    resume()
  }
  catch (e: unknown) {
    const data = (e as { data?: { data?: { code?: string, message?: string } } }).data?.data
    sendError.value = (data?.code === 'INVALID_BANK_ACCOUNT' && data.message) || (data?.code && MESSAGES[data.code]) || '沒辦法送出，請稍後再試一次。'
  }
  finally {
    sending.value = false
  }
}

// ── 等待結果 ──
const POLL_MS = 3000
const MAX_WAIT_MS = 60_000
const waited = ref(0)
const { pause, resume } = useIntervalFn(async () => {
  if (!waiting.value || stopped.value || waited.value >= MAX_WAIT_MS) return pause()
  waited.value += POLL_MS
  await $fetch(`/api/payments/${id}/refund-check`, { method: 'POST' }).catch(() => {})
  await refresh({ dedupe: 'defer' })
}, POLL_MS)

const slotText = computed(() => `${p.value.venue.name}・${formatSlotDate(p.value.date)} ${formatHour(p.value.start_hour)}–${formatHour(p.value.start_hour + p.value.hours)}`)
const summary = computed(() => {
  const f = refund.value
  if (!f) return []
  return [
    { label: '退款金額', value: `$${f.amount.toLocaleString('en-US')}` },
    { label: '退回帳戶', value: `${f.bank_name} ${f.account_masked}` },
    ...(f.receipt_no ? [{ label: '退款收據', value: f.receipt_no }] : []),
  ]
})
</script>

<template>
  <main class="mx-auto w-[min(760px,100%-32px)] pb-16">
    <PageHead
      :title="title"
      :description="slotText"
      :crumbs="[{ label: '首頁', to: '/' }, { label: '付／退款', to: '/my/payments?tab=refund' }, { label: title }]"
    />

    <NoticeBox v-if="error" tone="error" class="mb-4">
      更新失敗，下面是上一次讀到的資料。
      <button type="button" class="ml-2 inline-flex min-h-11 cursor-pointer items-center font-bold text-primary underline" @click="refresh()">重新讀取</button>
    </NoticeBox>

    <div class="grid gap-5">
      <AppPanel body="white">
        <p>{{ why }}</p>
        <p v-if="p.receipt_no" class="mt-2 text-[13px] text-muted-foreground">這筆付款的收據編號：{{ p.receipt_no }}</p>
      </AppPanel>

      <!-- 退款成功 -->
      <AppPanel v-if="refund?.status === 'succeeded'" body="white" class="text-center">
        <div aria-live="polite" class="px-2 py-4">
          <div class="mx-auto mb-4 grid size-24 place-items-center rounded-full bg-free-bg text-[40px] font-bold text-free-fg" aria-hidden="true">✓</div>
          <h2 class="text-[28px] font-bold">退款成功</h2>
          <p class="mt-1.5 text-muted-foreground">${{ refund.amount.toLocaleString('en-US') }} 已經轉到你的帳戶，退款收據也開好了。</p>
          <div class="mx-auto mt-5 max-w-[460px] rounded-lg border border-border bg-soft px-5 py-[18px] text-left">
            <InfoList :items="summary" />
          </div>
        </div>
      </AppPanel>

      <!-- 確認中滿 30 分鐘：不再自動查詢 -->
      <AppPanel v-else-if="waiting && stopped" body="white" class="text-center">
        <div aria-live="polite" class="px-2 py-4">
          <div class="mx-auto mb-4 grid size-24 place-items-center rounded-full bg-hold-bg text-hold-fg" aria-hidden="true">
            <Hourglass class="size-10" />
          </div>
          <h2 class="text-[28px] font-bold">退款還在確認</h2>
          <p class="mt-1.5 text-muted-foreground">銀行一直沒有回覆轉帳結果，已經交給場館向銀行確認，確認前不會重複轉帳。請稍後到「付／退款」查看結果。</p>
        </div>
      </AppPanel>

      <!-- 處理中、確認中 -->
      <AppPanel v-else-if="waiting" body="white" class="text-center">
        <div aria-live="polite" class="px-2 py-4">
          <div class="mx-auto mb-4 size-24 animate-spin rounded-full border-[6px] border-hold-bg border-t-hold-bd motion-reduce:animate-none" aria-hidden="true" />
          <h2 class="text-[28px] font-bold">退款確認中</h2>
          <p class="mt-1.5 text-muted-foreground">銀行還沒回覆轉帳結果，我們正在確認，確認前不會重複轉帳。你可以先離開，結果會顯示在「付／退款」。</p>
        </div>
      </AppPanel>

      <!-- 還沒退款，或退款失敗：填（修改）退款帳戶 -->
      <template v-else-if="p.can_apply">
        <NoticeBox v-if="refund?.status === 'failed'" tone="error">
          上一次退款沒有成功（{{ refundFailureText(refund.failure_reason) }}）。錢還在場館，修改帳戶後會重新退款。
        </NoticeBox>
        <div class="flex items-center justify-between gap-3 rounded-lg border-[1.5px] border-free-bd bg-free-bg/20 px-5 py-[18px]">
          <p class="font-bold">可退金額</p>
          <p class="text-[40px] font-extrabold tabular-nums leading-none text-success">${{ p.amount.toLocaleString('en-US') }}</p>
        </div>
        <AppPanel title="退款帳戶">
          <BankAccountFields v-model:valid="accountValid" v-model:account="account" />
        </AppPanel>
        <NoticeBox v-if="sendError" tone="error" role="alert">{{ sendError }}</NoticeBox>
        <div class="flex flex-wrap justify-between gap-3">
          <ActionButton kind="ghost" to="/my/payments?tab=refund">先不要</ActionButton>
          <ActionButton kind="primary" size="lg" :disabled="sending || !accountValid" @click="submit">
            {{ sending ? '送出中…' : refund ? '重新申請退款' : '送出退款帳戶' }}
          </ActionButton>
        </div>
      </template>

      <div>
        <ActionButton kind="ghost" class="w-[140px]" to="/my/payments?tab=refund">回付／退款</ActionButton>
      </div>
    </div>
  </main>
</template>
