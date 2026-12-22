<script setup lang="ts">
// 付款結果頁（循序圖 2 的最後一段；12/06 起畫面照 Stitch 設計稿「中間 Loading Page — 預約鎖定與付款確認」）。
// 顧客從綠界被導回來時，伺服器通知不一定到了，所以每 2 秒問一次後端，最多問 30 秒：
//   有付款收據 → 預約完成
//   還在確認 → 等待畫面；30 秒還沒好 → 請顧客稍後到預約明細查看（時段會繼續保留）
//   付款沒有完成 → 可以再付一次（進頁後要真的讀到 3 次待付款）；30 秒內讀不到那麼多次 → 暫時無法確認，可以重新確認
// 設計稿的樣子：深藍標題列（狀態標題＋保留倒數）、圓形進度、三個步驟、預約摘要一排、下面按鈕。
// 每一種結果都用同一個外框，只換標題、說明和步驟的進度（規則、文字照原本的，不改）。
import { useIntervalFn } from '@vueuse/core'
import { CircleCheck, CircleX, Hourglass, Loader, Lock, RefreshCw, Trophy, Undo2 } from '@lucide/vue'

definePageMeta({ middleware: 'member' })
useHead({ title: '付款結果' })

const id = Number(useRoute().params.id)
const { booking: fetched, error, refresh } = await useBooking(id)
if (error.value || !fetched.value) throw createError(pageFailure(error.value, '找不到這筆預約'))
// 畫面用的資料：只在讀成功時換新。自動更新最後一次讀取失敗時，Nuxt 會把資料清掉、整頁消失，
// 這裡保留上一份，上面提示「更新失敗」並給「重新讀取」（12/03 檢查 N7、12/07 問題盤點）
const booking = shallowRef(fetched.value)
// okReads：進這頁之後成功讀到幾次。待付款要「真的讀到」3 次（約 6 秒）還是待付款，才說付款沒有完成；
// 查詢還沒回來、或讀取失敗時，不能用舊資料斷定沒付成功、叫顧客再付一次（12/07 審查）
const okReads = ref(0)
watch(fetched, (v) => {
  if (!v) return
  booking.value = v
  okReads.value++
})

// 「再付一次」去了綠界又按「上一頁」回來：顧客可能在綠界付完了，之前讀到的「待付款」不能再用。
// 成功次數歸零、重新等最多 30 秒，要重新讀滿 3 次還是待付款才再顯示「付款沒有完成」（12/07 審查）。
// 跟輪詢一樣走 refresh()：同一時間只會有一個查詢，後發的會取消先發的，不會被比較舊的結果蓋掉
const { paying, payError, goPay } = usePayment({ onRestore: () => recheck(true) })

const POLL_MS = 2000
const MAX_WAIT_MS = 30_000
const waited = ref(0)

// 這幾種狀態還可能變：繼續問。預約已失效、付款結果還在確認的也是：通知幾秒後補到，畫面要跟著變（11/29）
const stillWaiting = computed(() => booking.value.status === 'payment_confirming' || booking.value.status === 'pending' || booking.value.late_payment_checking)
const timedOut = computed(() => waited.value >= MAX_WAIT_MS)

const { pause, resume } = useIntervalFn(async () => {
  if (!stillWaiting.value || timedOut.value) return pause()
  waited.value += POLL_MS
  // 上一次還沒回來就等它，不要取消重發（從綠界返回時的那次查詢也不會被輪詢取消掉）
  await refresh({ dedupe: 'defer' })
}, POLL_MS)

/** 重新確認：重新開始最多 30 秒的等待（輪詢可能已經停了）。fresh：之前讀到的結果不算數，從頭數成功次數 */
function recheck(fresh = false) {
  if (fresh) okReads.value = 0
  waited.value = 0
  resume()
  return refresh()
}

/** 畫面要顯示哪一種 */
const view = computed(() => {
  const b = booking.value
  if (b.status === 'paid' && b.receipt) return 'ok'
  if (b.status === 'refund_pending') return 'refund'
  if (b.status === 'payment_confirming') return timedOut.value ? 'late' : 'wait'
  // 待付款：剛從綠界回來的頭幾秒可能只是通知還沒到，先等一下；等不到就是沒付成功。
  // 30 秒到了卻沒成功讀到 3 次（查詢很慢或一直失敗）：不能斷定沒付成功，顯示「暫時無法確認」（12/07 審查）
  // 最近一次讀取失敗時也不能說沒付成功（按鈕會停用，文字卻叫顧客再付一次）：還在輪詢就繼續等，停了就是暫時無法確認
  if (b.status === 'pending') return okReads.value >= 3 && !error.value ? 'unpaid' : timedOut.value ? 'unknown' : 'wait'
  // 預約先失效、才付完被導回：時段已經釋放，不能用「時段會幫你保留」的等待畫面
  if (b.late_payment_checking) return 'late_check'
  // 取消中：錢還沒退回去，時段也還沒放出來，不能說「已經釋放」（12/22 專案檢查）
  if (b.status === 'cancelling') return 'cancelling'
  return 'closed' // 已失效、已取消
})

/** 標題列上面那一行小字（設計稿的螢光綠小標） */
const KICKER: Record<string, string> = {
  ok: 'MATCH READY・準備上場', wait: 'MATCH READY・即將開打', late: '時段繼續保留', refund: '款項會全額退還',
  late_check: '正在向綠界確認', unpaid: '時段還幫你保留著', unknown: '付款狀態待確認', closed: '時段已經釋放', cancelling: '退款處理中',
}

// 還在轉圈的畫面：等付款通知（30 秒內），或預約失效後還在確認付款
const spinning = computed(() => view.value === 'wait' || (view.value === 'late_check' && !timedOut.value))
// 圓圈裡的百分比：已經等了多久 ÷ 最多等 30 秒（只是讓顧客知道還在跑，不是真的進度）
const percent = computed(() => Math.min(99, Math.round((waited.value / MAX_WAIT_MS) * 100)))
const icon = computed(() => ({ ok: CircleCheck, late: Hourglass, unknown: Hourglass, refund: Undo2, unpaid: RefreshCw, closed: CircleX, cancelling: Undo2 }[view.value as string] ?? Loader))
const iconColor = computed(() => ({ ok: 'text-success', refund: 'text-book', closed: 'text-muted-foreground', unpaid: 'text-book', cancelling: 'text-book' }[view.value as string] ?? 'text-primary'))

/** 三個步驟：時段鎖定 → 付款 → 準備上場。失效、退款的不顯示（時段已經不是你的了） */
type StepState = 'done' | 'active' | 'todo'
const steps = computed(() => {
  const v = view.value
  // 待付款但保留期限已過：時段不一定還是顧客的，不顯示「時段已鎖定」
  if (v === 'refund' || v === 'closed' || v === 'cancelling' || v === 'late_check' || (booking.value.status === 'pending' && !held.value)) return []
  const pay: StepState = v === 'ok' ? 'done' : v === 'unpaid' ? 'todo' : 'active'
  return [
    { label: '1. 時段已鎖定', state: 'done' as StepState, icon: Lock },
    { label: v === 'ok' ? '2. 付款完成' : v === 'unpaid' ? '2. 等待付款' : '2. 確認付款中', state: pay, icon: RefreshCw },
    { label: '3. 準備上場', state: (v === 'ok' ? 'done' : 'todo') as StepState, icon: Trophy },
  ]
})

// 待付款的保留倒數（設計稿標題列右邊的「保留剩 mm:ss」）。付款確認中不受 15 分鐘限制，不顯示
// 先用伺服器算畫面時的時間，瀏覽器接手後才換成自己的，兩邊第一次畫出來的秒數一樣，不會閃（12/07 審查）
// 照伺服器時間走（跟預約明細同一個時鐘）：手機時鐘快慢都不影響付款入口截止與保留到期（12/07 第 5 輪審查）
const { now } = useServerNow(() => fetched.value?.server_time, 'payment-result-now')
// 送出第 13 分鐘起不能再進綠界：停在這頁跨過去，「再付一次」收起來（後端也會擋）
const canPayNow = computed(() => !!booking.value.can_pay && now.value < Date.parse(booking.value.pay_before))
// 保留期限還沒到：「暫時無法確認」的畫面才說時段還幫你保留著（期限過了倒數停在 00:00，不能再這樣說）
const held = computed(() => booking.value.status === 'pending' && now.value < Date.parse(booking.value.expires_at))
const holdLeft = computed(() => {
  const b = booking.value
  if (!held.value) return null
  const s = Math.max(0, Math.floor((Date.parse(b.expires_at) - now.value) / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
})

const summary = computed(() => {
  const b = booking.value
  return [
    { label: '場地', value: b.venue.name, cls: 'font-semibold' },
    { label: '時段', value: bookingSlotText(b), cls: 'font-mono font-semibold tabular-nums' },
    { label: '金額', value: `$${b.amount.toLocaleString('en-US')}`, cls: 'font-num text-[20px] leading-[30px] font-bold text-primary tabular-nums' },
    ...(b.receipt ? [{ label: '收據編號', value: b.receipt.receipt_no, cls: 'font-mono font-semibold' }] : []),
  ]
})
</script>

<template>
  <main v-if="booking" class="mx-auto w-[min(768px,100%-32px)] py-12 pb-20">
    <NoticeBox v-if="error" tone="error" class="mb-4">
      更新失敗，下面是上一次讀到的資料。
      <button type="button" class="ml-2 inline-flex min-h-11 cursor-pointer items-center font-bold text-primary underline" @click="recheck()">重新讀取</button>
    </NoticeBox>
    <div class="overflow-hidden rounded-xl border border-border bg-card shadow-panel">
      <!-- aria-live：狀態自動更新時，讀螢幕軟體會讀出新的結果 -->
      <div aria-live="polite">
        <!-- 深藍標題列：狀態標題＋保留倒數 -->
        <div class="flex flex-col justify-between gap-4 bg-navy px-6 py-6 text-navy-foreground sm:flex-row sm:items-center md:px-8">
          <div>
            <p class="text-[13px] font-semibold text-volt">{{ view === 'unpaid' && !held ? '付款期限已過' : KICKER[view] }}</p>
            <h1 class="font-brand text-[22px] leading-8 font-bold md:text-[26px] md:leading-9">
              <template v-if="view === 'ok'">預約完成</template>
              <template v-else-if="view === 'wait'">付款確認中</template>
              <template v-else-if="view === 'late'">付款還在確認</template>
              <template v-else-if="view === 'refund'">已收到付款，但預約沒有成立</template>
              <template v-else-if="view === 'late_check'">付款結果確認中</template>
              <template v-else-if="view === 'unpaid'">付款沒有完成</template>
              <template v-else-if="view === 'unknown'">暫時無法確認付款結果</template>
              <template v-else-if="view === 'cancelling'">預約已經取消，正在退款</template>
              <template v-else>這筆預約已經結束</template>
            </h1>
          </div>
          <!-- 倒數每秒變：aria-live="off"，不然讀螢幕軟體會一直念 -->
          <p v-if="holdLeft" role="timer" aria-live="off" class="inline-flex shrink-0 items-center gap-1 self-start rounded-full bg-volt px-3 py-1.5 font-semibold text-volt-foreground tabular-nums sm:self-center">
            <Hourglass class="size-4" aria-hidden="true" />保留剩 {{ holdLeft }}
          </p>
        </div>

        <div class="grid justify-items-center gap-6 p-6 text-center md:p-8">
          <!-- 圓形進度（設計稿）：轉圈表示還在等，中間顯示等了幾成；其他結果換成圖示 -->
          <div
            v-if="spinning"
            class="relative grid size-28 place-items-center rounded-full border-4 border-surface-high bg-field"
            role="progressbar"
            aria-live="off"
            aria-label="付款確認進度"
            :aria-valuenow="percent"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <span class="spin absolute -inset-1 rounded-full border-4 border-primary border-t-transparent" aria-hidden="true" />
            <span class="font-mono font-semibold text-primary tabular-nums">{{ percent }}%</span>
          </div>
          <span v-else class="grid size-28 place-items-center rounded-full border-4 border-surface-high bg-field" aria-hidden="true">
            <component :is="icon" class="size-12" :class="iconColor" />
          </span>

          <div class="grid max-w-md gap-1">
            <template v-if="view === 'ok'">
              <p class="text-muted-foreground">付款成功，收據已經開好了。</p>
            </template>
            <template v-else-if="view === 'wait'">
              <h2 class="font-brand text-[20px] leading-[30px] font-bold">正在向綠界確認付款結果…</h2>
              <p class="text-muted-foreground">正在等綠界通知我們付款結果。{{ booking.status === 'pending' && !held ? '' : '時段會幫你保留，不用重新付款。' }}</p>
              <p class="text-[13px] text-muted-foreground">畫面會自動更新，最多等 30 秒。</p>
            </template>
            <template v-else-if="view === 'late'">
              <p class="text-muted-foreground">時段會繼續幫你保留。確認完成後狀態會自動變成已付款，不用再付一次。</p>
            </template>
            <template v-else-if="view === 'refund'">
              <p class="text-muted-foreground">{{ lateReasonText(booking.late_reason) }}。這筆款項會全額退還，請到預約明細填寫退款帳戶。</p>
            </template>
            <template v-else-if="view === 'late_check'">
              <p class="text-muted-foreground">
                預約已逾時，時段已釋放。我們正在向綠界確認付款結果，請稍後到預約明細查看。若確認已付款，且場次尚未開始、時段仍空著、沒有暫停開放、場地也還開放中，預約會成立。若已付款但預約未成立，請到預約明細填寫退款帳戶，我們會全額退款。
              </p>
              <!-- 30 秒內自動更新；之後收掉進度，說明留著 -->
              <p v-if="!timedOut" class="text-[13px] text-muted-foreground">畫面會自動更新，最多等 30 秒。</p>
            </template>
            <template v-else-if="view === 'unpaid'">
              <p class="text-muted-foreground">{{ canPayNow ? '我們沒有收到這筆付款。時段還幫你保留著，可以再付一次。' : held ? '我們沒有收到這筆付款，已經過了可以進入付款頁的時間。請到預約明細取消並重新預約。' : '我們沒有收到這筆付款，付款期限已經過了。請到預約明細查看最新狀態。' }}</p>
            </template>
            <template v-else-if="view === 'unknown'">
              <p class="text-muted-foreground">目前讀不到最新的付款狀態，請先不要再付一次。{{ held ? '時段還幫你保留著，' : '' }}請按「重新確認」，或稍後到預約明細查看。</p>
            </template>
            <template v-else-if="view === 'cancelling'">
              <p class="text-muted-foreground">這筆預約已經取消，正在退款。退款進度請到預約明細查看。</p>
            </template>
            <template v-else>
              <p class="text-muted-foreground">預約已失效或已取消，時段已經釋放。</p>
            </template>
          </div>

          <!-- 三個步驟（設計稿的橫排步驟） -->
          <ol v-if="steps.length" class="grid w-full grid-cols-3 gap-2">
            <li
              v-for="s in steps"
              :key="s.label"
              class="grid justify-items-center gap-1 rounded-md p-2 text-[13px] font-semibold"
              :class="s.state === 'active' ? 'bg-primary text-primary-foreground shadow-soft' : 'border border-border bg-field'"
            >
              <CircleCheck v-if="s.state === 'done'" class="size-5 text-success" aria-hidden="true" />
              <component :is="s.icon" v-else class="size-5" :class="s.state === 'active' ? 'pulse' : 'text-muted-foreground'" aria-hidden="true" />
              <span :class="s.state === 'todo' && 'text-muted-foreground'">{{ s.label }}</span>
            </li>
          </ol>

          <!-- 預約摘要一排 -->
          <dl class="grid w-full gap-4 rounded-lg border border-border bg-field p-4 text-left sm:grid-cols-3" :class="summary.length > 3 && 'sm:grid-cols-2'">
            <div v-for="s in summary" :key="s.label">
              <dt class="text-[13px] font-semibold text-muted-foreground">{{ s.label }}</dt>
              <dd class="m-0" :class="s.cls">{{ s.value }}</dd>
            </div>
          </dl>

          <NoticeBox v-if="payError" tone="error" class="w-full text-left">{{ payError }}</NoticeBox>

          <div class="flex flex-wrap justify-center gap-3">
            <!-- 最近一次讀取失敗時先不能按：上一份資料可能是舊的（其實已經付了），等重新讀到可以付款的狀態再開放（12/07 審查） -->
            <ActionButton v-if="view === 'unpaid' && canPayNow" kind="book" class="w-[140px]" :disabled="paying || !!error" @click="goPay(booking.id)">
              {{ paying ? '前往付款中…' : '再付一次' }}
            </ActionButton>
            <ActionButton v-if="view === 'unknown'" kind="primary" class="w-[140px]" @click="recheck()">重新確認</ActionButton>
            <ActionButton :kind="(view === 'unpaid' && canPayNow) || view === 'unknown' ? 'ghost' : 'primary'" class="w-[140px]" :to="`/my/bookings/${booking.id}`">預約明細</ActionButton>
            <ActionButton kind="ghost" class="w-[140px]" to="/">回首頁</ActionButton>
          </div>
        </div>
      </div>
    </div>
    <p class="mt-4 text-center text-[13px] font-semibold text-muted-foreground">
      預約編號 <span class="font-mono">{{ booking.id }}</span>・如有疑問請聯繫場館櫃檯 03-123-4567
    </p>
  </main>
</template>

<style scoped>
.spin { animation: spin 1s linear infinite; }
.pulse { animation: pulse 1.4s ease-in-out infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes pulse { 50% { opacity: .5; } }
@media (prefers-reduced-motion: reduce) { .spin, .pulse { animation: none; } }
</style>
