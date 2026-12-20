<script setup lang="ts">
// 退款結果（設計稿 docs/設計稿/退款結果.html、功能清單 C4）。看最新的一筆退款：
//   退款成功 → 金額、退回帳戶、退款收據
//   處理中、確認中 → 等待畫面，每 3 秒自動重新查詢，最多查 1 分鐘（之後請顧客到付／退款看）
//   確認中滿 30 分鐘 → 系統已經不再自動向銀行查（交給管理者），不再詢問、不轉圈，請顧客稍後再看（12/17）
//   退款失敗 → 可以修改退款帳戶
// 確認中的時候，每 3 秒先請後端向銀行查一次（POST /api/bookings/{id}/refund-check），再重新讀預約明細，
// 所以停在這一頁就會看到結果。預約明細的 GET 只讀，不會順便查銀行（11/27 修 L4）。沒有退款的預約當成沒有這一頁。
import { useIntervalFn } from '@vueuse/core'
import { Hourglass } from '@lucide/vue'

definePageMeta({ middleware: 'member' })
useHead({ title: '退款結果' })

const id = Number(useRoute().params.id)
const { booking: fetched, error, refresh } = await useBooking(id)
if (error.value || !fetched.value?.refund) throw createError({ statusCode: 404, statusMessage: '這筆預約沒有退款', fatal: true })
// 畫面用的資料：只在讀成功時換新。自動更新最後一次讀取失敗時，Nuxt 會把資料清掉、整頁消失，
// 這裡保留上一份，上面提示「更新失敗」並給「重新讀取」（12/03 檢查 N7、12/07 問題盤點）
const booking = shallowRef(fetched.value)
watch(fetched, (v) => { if (v?.refund) booking.value = v })
const refund = computed(() => booking.value.refund)

const POLL_MS = 3000
const MAX_WAIT_MS = 60_000
const waited = ref(0)
const waiting = computed(() => refund.value?.status === 'processing' || refund.value?.status === 'confirming')
// 確認中滿 30 分鐘：後端不會再向銀行查，再問也是一樣的結果
const stopped = computed(() => !!refund.value?.auto_check_stopped)

const { pause } = useIntervalFn(async () => {
  if (!waiting.value || stopped.value || waited.value >= MAX_WAIT_MS) return pause()
  waited.value += POLL_MS
  // 查詢失敗不影響畫面：照舊重新讀明細，3 秒後再試
  await $fetch(`/api/bookings/${id}/refund-check`, { method: 'POST' }).catch(() => {})
  // 上一次還沒回來就等它，不要取消重發（網路慢超過 3 秒時，一直取消會永遠拿不到新資料）
  await refresh({ dedupe: 'defer' })
}, POLL_MS)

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
  <main v-if="booking && refund" class="mx-auto w-[min(760px,100%-32px)] py-10 pb-20">
    <NoticeBox v-if="error" tone="error" class="mb-4">
      更新失敗，下面是上一次讀到的資料。
      <button type="button" class="ml-2 inline-flex min-h-11 cursor-pointer items-center font-bold text-primary underline" @click="refresh()">重新讀取</button>
    </NoticeBox>
    <AppPanel body="white" class="text-center">
      <!-- aria-live：狀態自動更新時，讀螢幕軟體會讀出新的結果 -->
      <div aria-live="polite" class="px-2 py-4">
        <template v-if="refund.status === 'succeeded'">
          <div class="mx-auto mb-4 grid size-24 place-items-center rounded-full bg-free-bg text-[40px] font-bold text-free-fg" aria-hidden="true">✓</div>
          <h1 class="text-[28px] font-bold">退款成功</h1>
          <p class="mt-1.5 text-muted-foreground">${{ refund.amount.toLocaleString('en-US') }} 已經轉到你的帳戶，預約已取消，退款收據也開好了。</p>
          <div class="mx-auto mt-5 max-w-[460px] rounded-lg border border-border bg-soft px-5 py-[18px] text-left">
            <InfoList :items="summary" />
          </div>
          <div class="mt-5 flex flex-wrap justify-center gap-3">
            <ActionButton kind="ghost" class="w-40" :to="`/my/bookings/${booking.id}/refund-receipt`">查看退款收據</ActionButton>
            <ActionButton kind="primary" class="w-[140px]" to="/my/payments?tab=refund">付／退款</ActionButton>
          </div>
        </template>

        <template v-else-if="refund.status === 'failed'">
          <div class="mx-auto mb-4 grid size-24 place-items-center rounded-full bg-error-container text-[40px] font-bold text-error-foreground" aria-hidden="true">!</div>
          <h1 class="text-[28px] font-bold">退款沒有成功</h1>
          <p class="mt-1.5 text-muted-foreground">{{ refundFailureText(refund.failure_reason) }}。{{ refundFailureNext(refund.reason) }}</p>
          <div class="mt-5 flex justify-center">
            <ActionButton kind="primary" class="w-40" :to="`/my/bookings/${booking.id}/cancel`">修改退款帳戶</ActionButton>
          </div>
        </template>

        <template v-else-if="stopped">
          <div class="mx-auto mb-4 grid size-24 place-items-center rounded-full bg-hold-bg text-hold-fg" aria-hidden="true">
            <Hourglass class="size-10" />
          </div>
          <h1 class="text-[28px] font-bold">退款還在確認</h1>
          <p class="mt-1.5 text-muted-foreground">銀行一直沒有回覆轉帳結果，已經交給場館向銀行確認，確認前不會重複轉帳。請稍後到「付／退款」查看結果。</p>
          <div class="mt-5 flex justify-center">
            <ActionButton kind="ghost" class="w-40" to="/my/payments?tab=refund">到付／退款</ActionButton>
          </div>
        </template>

        <template v-else>
          <div class="mx-auto mb-4 size-24 animate-spin rounded-full border-[6px] border-hold-bg border-t-hold-bd motion-reduce:animate-none" aria-hidden="true" />
          <h1 class="text-[28px] font-bold">退款確認中</h1>
          <p class="mt-1.5 text-muted-foreground">銀行還沒回覆轉帳結果，我們正在確認，確認前不會重複轉帳。你可以先離開，結果會顯示在「付／退款」。</p>
          <div class="mt-5 flex justify-center">
            <ActionButton kind="ghost" class="w-40" to="/my/payments?tab=refund">到付／退款</ActionButton>
          </div>
        </template>
      </div>
    </AppPanel>
  </main>
</template>
