<script setup lang="ts">
// 付款結果頁（設計稿 docs/設計稿/付款結果.html、循序圖 2 的最後一段）。
// 顧客從綠界被導回來時，伺服器通知不一定到了，所以每 2 秒問一次後端，最多問 30 秒：
//   有付款收據 → 預約完成
//   還在確認 → 等待畫面；30 秒還沒好 → 請顧客稍後到預約明細查看（時段會繼續保留）
//   付款沒有完成 → 可以再付一次
import { useIntervalFn } from '@vueuse/core'

definePageMeta({ middleware: 'member' })
useHead({ title: '付款結果' })

const id = Number(useRoute().params.id)
const { booking, error, refresh } = await useBooking(id)
if (error.value || !booking.value) throw createError({ statusCode: 404, statusMessage: '找不到這筆預約', fatal: true })

// 「再付一次」去了綠界又按「上一頁」回來：重新查一次（輪詢可能已經停了），畫面才是最新的狀態。
// 跟輪詢一樣走 refresh()：同一時間只會有一個查詢，後發的會取消先發的，不會被比較舊的結果蓋掉
const { paying, payError, goPay } = usePayment({ onRestore: () => refresh() })

const POLL_MS = 2000
const MAX_WAIT_MS = 30_000
const waited = ref(0)

// 這幾種狀態還可能變：繼續問。預約已失效、付款結果還在確認的也是：通知幾秒後補到，畫面要跟著變（11/29）
const stillWaiting = computed(() => booking.value?.status === 'payment_confirming' || booking.value?.status === 'pending' || !!booking.value?.late_payment_checking)
const timedOut = computed(() => waited.value >= MAX_WAIT_MS)

const { pause } = useIntervalFn(async () => {
  if (!stillWaiting.value || timedOut.value) return pause()
  waited.value += POLL_MS
  // 上一次還沒回來就等它，不要取消重發（從綠界返回時的那次查詢也不會被輪詢取消掉）
  await refresh({ dedupe: 'defer' })
}, POLL_MS)

/** 畫面要顯示哪一種 */
const view = computed(() => {
  const b = booking.value!
  if (b.status === 'paid' && b.receipt) return 'ok'
  if (b.status === 'refund_pending') return 'refund'
  if (b.status === 'payment_confirming') return timedOut.value ? 'late' : 'wait'
  // 待付款：剛從綠界回來的頭幾秒可能只是通知還沒到，先等一下；等不到就是沒付成功
  if (b.status === 'pending') return waited.value < 6000 ? 'wait' : 'unpaid'
  // 預約先失效、才付完被導回：時段已經釋放，不能用「時段會幫你保留」的等待畫面
  if (b.late_payment_checking) return 'late_check'
  return 'closed' // 已失效、已取消
})

const summary = computed(() => {
  const b = booking.value!
  return [
    { label: '場地', value: b.venue.name },
    { label: '時段', value: bookingSlotText(b) },
    { label: '金額', value: `$${b.amount.toLocaleString('en-US')}` },
    ...(b.receipt ? [{ label: '收據編號', value: b.receipt.receipt_no }] : []),
  ]
})
</script>

<template>
  <main v-if="booking" class="mx-auto w-[min(760px,100%-32px)] py-10 pb-20">
    <AppPanel body="white" class="text-center">
      <!-- aria-live：狀態自動更新時，讀螢幕軟體會讀出新的結果 -->
      <div aria-live="polite">
        <template v-if="view === 'ok'">
          <h1 class="text-[28px] font-black">預約完成</h1>
          <p class="mt-2 text-muted-foreground">付款成功，收據已經開好了。</p>
        </template>
        <template v-else-if="view === 'wait'">
          <h1 class="text-[28px] font-black">付款確認中</h1>
          <p class="mt-2 text-muted-foreground">正在等綠界通知我們付款結果。時段會幫你保留，不用重新付款。</p>
          <div class="mx-auto mt-5 h-1.5 w-48 overflow-hidden rounded-full bg-muted" aria-hidden="true"><i class="wait-bar block h-full w-1/3 rounded-full bg-primary" /></div>
          <p class="mt-3 text-sm text-muted-foreground">畫面會自動更新，最多等 30 秒。</p>
        </template>
        <template v-else-if="view === 'late'">
          <h1 class="text-[28px] font-black">付款還在確認</h1>
          <p class="mt-2 text-muted-foreground">時段會繼續幫你保留。確認完成後狀態會自動變成已付款，不用再付一次。</p>
        </template>
        <template v-else-if="view === 'refund'">
          <h1 class="text-[28px] font-black">已收到付款，但預約沒有成立</h1>
          <p class="mt-2 text-muted-foreground">{{ lateReasonText(booking.late_reason) }}。這筆款項會全額退還，請到預約明細填寫退款帳戶。</p>
        </template>
        <template v-else-if="view === 'late_check'">
          <h1 class="text-[28px] font-black">付款結果確認中</h1>
          <p class="mt-2 text-muted-foreground">
            預約已逾時，時段已釋放。我們正在向綠界確認付款結果，請稍後到預約明細查看。若確認已付款，且場次尚未開始、時段仍空著、沒有暫停開放、場地也還開放中，預約會成立。若已付款但預約未成立，請到預約明細填寫退款帳戶，我們會全額退款。
          </p>
          <!-- 30 秒內自動更新；之後收掉進度條，說明留著 -->
          <template v-if="!timedOut">
            <div class="mx-auto mt-5 h-1.5 w-48 overflow-hidden rounded-full bg-muted" aria-hidden="true"><i class="wait-bar block h-full w-1/3 rounded-full bg-primary" /></div>
            <p class="mt-3 text-sm text-muted-foreground">畫面會自動更新，最多等 30 秒。</p>
          </template>
        </template>
        <template v-else-if="view === 'unpaid'">
          <h1 class="text-[28px] font-black">付款沒有完成</h1>
          <p class="mt-2 text-muted-foreground">我們沒有收到這筆付款。時段還幫你保留著，可以再付一次。</p>
        </template>
        <template v-else>
          <h1 class="text-[28px] font-black">這筆預約已經結束</h1>
          <p class="mt-2 text-muted-foreground">預約已失效或已取消，時段已經釋放。</p>
        </template>
      </div>

      <div class="mx-auto mt-6 max-w-[420px] rounded-md border border-border bg-soft px-5 py-4 text-left">
        <InfoList :items="summary" />
      </div>

      <NoticeBox v-if="payError" tone="error" class="mx-auto mt-4 max-w-[420px] text-left">{{ payError }}</NoticeBox>

      <div class="mt-6 flex flex-wrap justify-center gap-3">
        <ActionButton v-if="view === 'unpaid' && booking.can_pay" kind="book" class="w-[140px]" :disabled="paying" @click="goPay(booking.id)">
          {{ paying ? '前往付款中…' : '再付一次' }}
        </ActionButton>
        <ActionButton :kind="view === 'unpaid' && booking.can_pay ? 'ghost' : 'primary'" class="w-[140px]" :to="`/my/bookings/${booking.id}`">預約明細</ActionButton>
        <ActionButton kind="ghost" class="w-[140px]" to="/">回首頁</ActionButton>
      </div>
    </AppPanel>
  </main>
</template>

<style scoped>
/* 等待中的進度條：左右來回，表示「還在處理」 */
.wait-bar { animation: slide 1.4s ease-in-out infinite alternate; }
@keyframes slide { from { transform: translateX(0); } to { transform: translateX(200%); } }
@media (prefers-reduced-motion: reduce) { .wait-bar { animation: none; width: 100%; opacity: .5; } }
</style>
