<script setup lang="ts">
// 付／退款（功能清單 B4，12/06 使用者提出、12/07 擴充）：跟錢有關、還沒成立或已取消的預約，版面照「我的預約」。
//   付款：送出預約後到了綠界又直接離開的，可以在這裡重新前往付款；付款確認中的可以看明細
//   退款：取消了或付款後預約沒成立的，可以從這裡進去填寫（或修改）退款帳戶、看退款進度；
//         退完的也留著當紀錄（看退款收據）。每筆都寫退多少錢
// 哪些預約要列、每筆的按鈕在 shared/utils/billing.ts。按鈕連到原本的取消與退款頁、預約明細，這一頁不另外做表單。
// 目前看哪一區放在網址（?tab=refund），重新整理、上一頁都還在。
import type { BillingList, BookingListItem, ExtraPaymentItem } from '#shared/types/booking'
import { billingAction, billingChip, type BillingGroup } from '#shared/utils/billing'
import { formatHour } from '#shared/utils/slot'
import { useDocumentVisibility } from '@vueuse/core'

definePageMeta({ middleware: 'member' })
useHead({ title: '付／退款' })

const route = useRoute()
const { data: fetched, error, refresh: refetch } = await useFetch<BillingList>('/api/bookings/billing')

// 畫面用的資料：只在讀成功時換新。讀取失敗時保留上一份，上面另外提示「更新失敗」，
// 不會變成「沒有付款的預約」讓顧客以為沒事（12/07 審查）
const data = shallowRef<BillingList | null>(fetched.value ?? null)
watch(fetched, (v) => { if (v) data.value = v })
// 重新讀：上一次還沒回來就等它，不要取消（useFetch 預設會取消前一次，網路慢時會一直拿不到新資料）
const refresh = () => refetch({ dedupe: 'defer' })

// 網址沒指定哪一區：付款區有東西就看付款，沒有而退款區有，就直接看退款，不用再點一次
const tab = computed<BillingGroup>(() => {
  if (route.query.tab === 'refund' || route.query.tab === 'pay') return route.query.tab
  return !data.value?.pay.length && (data.value?.refund.length || data.value?.extra.length) ? 'refund' : 'pay'
})
const items = computed(() => data.value?.[tab.value] ?? [])
const extras = computed(() => data.value?.extra ?? [])
/** 分頁標籤上的數字：退款區連同收了要退的款項一起算 */
const countOf = (t: BillingGroup) => (data.value?.[t].length ?? 0) + (t === 'refund' ? extras.value.length : 0)
// 切換分區時順便重新讀一次，看到的是最新狀態
function switchTab(t: BillingGroup) {
  refresh()
  return navigateTo({ path: '/my/payments', query: { tab: t } })
}

const TABS: { key: BillingGroup, label: string }[] = [{ key: 'pay', label: '付款' }, { key: 'refund', label: '退款' }]

// ── 前往綠界 ──
// 從綠界按上一頁回來（瀏覽器拿出離開前的畫面）要重新查：可能已經付好、或已經過了付款期限
const { paying, payError, goPay } = usePayment({ onRestore: () => refresh() })
const payingId = ref<number | null>(null)
async function pay(b: BookingListItem) {
  payingId.value = b.id
  if (await goPay(b.id) === 'failed') refresh()
}

// ── 待付款的倒數、自動更新 ──
// 照伺服器時間走的「現在」（裝置時鐘快或慢都不影響，app/composables/useServerNow.ts）
const { now } = useServerNow(() => data.value?.server_time, 'my-billing-now')

/**
 * 現在還能不能進綠界：後端說可以，而且照伺服器時間還沒過付款入口截止（送出後 13 分鐘）。
 * 後端說不行就一定不行；頁面開著跨過第 13 分鐘，按鈕當下就換掉（12/07 審查）
 */
const canPay = (b: BookingListItem) => b.status === 'pending' && b.can_pay && now.value < Date.parse(b.pay_before)
/** 照伺服器時間已經過了付款期限、資料還沒更新（例如網路斷了）：先不給任何按鈕，免得按了才知道不能做 */
const expiredByClock = (b: BookingListItem) => b.status === 'pending' && now.value >= Date.parse(b.expires_at)
/** 給 billingAction 的那一筆：can_pay 換成照畫面時鐘算的 */
const withClock = (b: BookingListItem) => ({ ...b, can_pay: canPay(b) })
const action = (b: BookingListItem) => billingAction(withClock(b))

// 還沒結清的（退完的紀錄以外）：付款確認、退款轉帳、晚到付款都可能在顧客停在這頁時有結果
const unsettled = computed(() => [...(data.value?.pay ?? []), ...(data.value?.refund ?? [])].some(b => b.status !== 'cancelled' || b.late_payment_checking)
  || !!data.value?.extra.some(x => x.refund?.status !== 'succeeded'))
const POLL_MS = 15_000 // 有還沒結清的才每 15 秒重新讀；都結清了就不讀
// 輪詢間隔用 performance.now() 自己算經過多久，不跟伺服器時間混著減：第一次讀取失敗時還沒有伺服器時間，
// 重試成功後兩種時間一減會差很多，輪詢就會延後（12/07 第 4 輪審查）
const elapsed = () => (import.meta.client ? performance.now() : 0)
let lastPoll = elapsed()
const visibility = useDocumentVisibility()
let prev = now.value
watch(now, (t) => {
  const before = prev
  prev = t
  if (visibility.value !== 'visible') return
  // 上一秒到這一秒之間，有待付款跨過付款入口截止或付款期限：馬上重新讀（按鈕換成「取消並重新預約」、或這筆消失）
  const crossed = data.value?.pay.some(b => b.status === 'pending'
    && [b.pay_before, b.expires_at].some(x => Date.parse(x) <= t && Date.parse(x) > before))
  if (crossed || (unsettled.value && elapsed() - lastPoll >= POLL_MS)) {
    lastPoll = elapsed()
    refresh()
  }
})
// 切回這個分頁時馬上更新
watch(visibility, (v) => { if (v === 'visible') { lastPoll = elapsed(); refresh() } })

// 從頁首進來、網址沒指定哪一區時，把自動選到的那一區寫進網址：之後自動更新多出另一區的資料，畫面也不會自己跳走；
// 從明細按「回上一頁」也會回到同一區（12/07 審查）。用 replace，不多一筆上一頁。
// 掛載後第一次有資料時寫一次：第一次讀取失敗、按「重新讀取」成功的也會寫（12/07 第 3 輪審查）
let tabWritten = false
function writeTabOnce() {
  if (tabWritten || !data.value) return
  tabWritten = true
  if (route.query.tab !== 'pay' && route.query.tab !== 'refund') navigateTo({ path: '/my/payments', query: { tab: tab.value } }, { replace: true })
}
onMounted(() => {
  writeTabOnce()
  watch(data, writeTabOnce)
})
const minutesLeft = (b: BookingListItem) => Math.max(1, Math.ceil((Date.parse(b.expires_at) - now.value) / 60e3))

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']
function dateParts(date: string) {
  const [, m, d] = date.split('-').map(Number)
  return { month: `${m} 月`, day: d, weekday: `週${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]}` }
}

/** 收了要退的款項：下面一句說明、按鈕的字（12/07 ACID 檢查 F3） */
function extraNote(x: ExtraPaymentItem): { text: string, tone: 'warn' | 'muted' } {
  const why = x.reason === 'duplicate' ? '這筆預約付了兩次，多付的這筆全額退款' : '綠界收到的金額跟預約金額不一樣，退回實際收到的金額'
  if (!x.refund) return { text: `${why}，請填寫退款帳戶`, tone: 'warn' }
  if (x.refund.status === 'failed') {
    return x.refund.failure_reason === 'invalid_account'
      ? { text: '退款失敗：帳號有誤，請修改帳戶', tone: 'warn' }
      : { text: '退款失敗：重新轉帳 3 次都沒有成功，請修改帳戶', tone: 'warn' }
  }
  if (x.refund.status === 'succeeded') return { text: '退款完成，錢已經退回你的帳戶', tone: 'muted' }
  return { text: '退款處理中，退款成功後會產生退款收據', tone: 'muted' }
}
function extraLabel(x: ExtraPaymentItem): string {
  if (!x.refund) return '填寫退款帳戶'
  if (x.refund.status === 'failed') return '修改退款帳戶'
  return x.refund.status === 'succeeded' ? '退款明細' : '查看退款進度'
}

/** 每一筆下面的一句說明：現在卡在哪、要做什麼 */
function note(b: BookingListItem): { text: string, tone: 'warn' | 'muted' } {
  switch (b.status) {
    case 'pending': if (expiredByClock(b)) return { text: '付款期限已過，正在更新…', tone: 'muted' }
      return canPay(b)
      ? { text: `剩 ${minutesLeft(b)} 分鐘付款`, tone: 'warn' }
      : { text: '已經不能再進入付款頁，可以取消後重訂同一段時間', tone: 'warn' }
    case 'payment_confirming': return { text: '正在等綠界通知付款結果', tone: 'muted' }
    case 'expired': return { text: '付款結果還在向綠界確認', tone: 'muted' }
    case 'refund_pending': return { text: '已收到付款，但預約沒有成立，請填寫退款帳戶，全額退款', tone: 'warn' }
    case 'cancelling':
      if (b.refund_failure === 'invalid_account') return { text: '退款失敗：帳號有誤，請修改帳戶', tone: 'warn' }
      if (b.refund_failure) return { text: '退款失敗：重新轉帳 3 次都沒有成功，請修改帳戶', tone: 'warn' }
      return { text: '退款處理中，退款成功後會產生退款收據', tone: 'muted' }
    case 'cancelled': return b.late_payment_checking
      ? { text: '預約已取消，取消後的付款結果還在向綠界確認；有扣款會全額退款', tone: 'muted' }
      : { text: '退款完成，錢已經退回你的帳戶', tone: 'muted' }
    default: return { text: '', tone: 'muted' }
  }
}
</script>

<template>
  <main class="mx-auto w-[min(860px,100%-32px)] pb-20">
    <PageHead
      title="付／退款"
      :description="tab === 'pay'
        ? '還沒付款的預約。到了綠界又離開的，可以從這裡重新前往付款。'
        : '取消或沒成立的預約退多少錢、退到哪了。可以從這裡填寫或修改退款帳戶，退完的也留著紀錄。'"
      :crumbs="[{ label: '首頁', to: '/' }, { label: '付／退款' }]"
    />

    <div class="mb-4">
      <!-- 數字是那一區有幾筆 -->
      <SegmentTabs :tabs="TABS" :active="tab" label="付款或退款" panel-id="billing-panel" @select="switchTab">
        <template #default="{ tab: t }">{{ t.label }}（{{ countOf(t.key) }}）</template>
      </SegmentTabs>
    </div>

    <!-- 讀取失敗：有上一份就照常顯示、上面提示；一份都沒有就只顯示錯誤，不顯示「沒有預約」 -->
    <NoticeBox v-if="error" tone="error" class="mb-4">
      {{ data ? '更新失敗，下面是上一次讀到的資料。' : '讀不到付款與退款的資料。' }}
      <button type="button" class="ml-2 inline-flex min-h-11 cursor-pointer items-center font-bold text-primary underline" @click="refresh()">重新讀取</button>
    </NoticeBox>

    <div
      v-if="data || !error"
      id="billing-panel" role="tabpanel" tabindex="0" :aria-labelledby="tabId('billing-panel', tab)"
      class="rounded-2xl focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-ring"
    >
      <!-- 收了要退的款項（重複付款、金額不符，12/07 ACID 檢查 F3）：退款區最上面，以付款為單位 -->
      <ul v-if="tab === 'refund' && extras.length" class="mb-3.5 grid gap-3.5" aria-label="收了要退的款項">
        <li v-for="x in extras" :key="`x${x.payment_id}`">
          <article class="item grid items-center gap-x-[18px] gap-y-3 rounded-2xl border border-border bg-card px-[18px] py-4 shadow-sm">
            <div class="rounded-md border border-border bg-soft py-2 text-center leading-[1.15]">
              <small class="block text-[12px] text-muted-foreground">{{ dateParts(x.date).month }}</small>
              <b class="block font-num text-[28px] font-bold tabular-nums">{{ dateParts(x.date).day }}</b>
              <small class="block text-[12px] text-muted-foreground">{{ dateParts(x.date).weekday }}</small>
            </div>
            <div class="min-w-0">
              <h2 class="truncate text-[17px] font-bold">{{ x.reason === 'duplicate' ? '重複付款' : '付款金額不符' }}・{{ x.venue.name }}</h2>
              <p class="text-[13.5px] text-muted-foreground">{{ formatHour(x.start_hour) }}–{{ formatHour(x.start_hour + x.hours) }}</p>
              <p class="text-[14px] font-bold" :class="x.refund?.status === 'succeeded' ? 'text-success' : 'text-foreground'">
                {{ x.refund?.status === 'succeeded' ? '已退' : '退款' }} ${{ x.amount.toLocaleString('en-US') }}
              </p>
              <p class="text-[13px]" :class="extraNote(x).tone === 'warn' ? 'font-bold text-[#7A4D00]' : 'text-muted-foreground'">{{ extraNote(x).text }}</p>
            </div>
            <div class="right flex gap-2.5">
              <StatusChip :status="x.refund?.status ?? 'refund_pending'" size="sm" />
              <ActionButton :kind="extraNote(x).tone === 'warn' ? 'primary' : 'ghost'" class="w-[148px] text-[14px]" :to="`/my/extra/${x.payment_id}`">
                {{ extraLabel(x) }}
              </ActionButton>
            </div>
          </article>
        </li>
      </ul>

      <ul v-if="items.length" class="grid gap-3.5" :aria-label="tab === 'pay' ? '要付款的預約' : '退款的預約'">
        <li v-for="b in items" :key="b.id">
          <!-- 不像我的預約整張卡片是連結：右邊的「前往付款」是真的按鈕，不能包在連結裡；場地名稱連到明細 -->
          <article class="item grid items-center gap-x-[18px] gap-y-3 rounded-2xl border border-border bg-card px-[18px] py-4 shadow-sm">
            <div class="rounded-md border border-border bg-soft py-2 text-center leading-[1.15]">
              <small class="block text-[12px] text-muted-foreground">{{ dateParts(b.date).month }}</small>
              <b class="block font-num text-[28px] font-bold tabular-nums">{{ dateParts(b.date).day }}</b>
              <small class="block text-[12px] text-muted-foreground">{{ dateParts(b.date).weekday }}</small>
            </div>

            <div class="min-w-0">
              <!-- 標題本身不截斷（截斷的 overflow 會把連結多出來的可點範圍裁掉），交給裡面的連結截斷 -->
              <h2 class="text-[17px] font-bold">
                <!-- 可點範圍至少 44px 高：上下各多 10px，用負邊界抵掉，看起來的行高不變 -->
                <NuxtLink :to="`/my/bookings/${b.id}`" class="-my-2.5 block truncate py-2.5 text-foreground no-underline hover:text-primary hover:underline">{{ b.venue.name }}</NuxtLink>
              </h2>
              <p class="text-[13.5px] text-muted-foreground">{{ formatHour(b.start_hour) }}–{{ formatHour(b.start_hour + b.hours) }}・${{ b.amount.toLocaleString('en-US') }}</p>
              <p v-if="b.refund_amount !== null" class="text-[14px] font-bold" :class="b.status === 'cancelled' ? 'text-success' : 'text-foreground'">
                {{ b.status === 'cancelled' ? '已退' : '退款' }} ${{ b.refund_amount.toLocaleString('en-US') }}
              </p>
              <p class="text-[13px]" :class="note(b).tone === 'warn' ? 'font-bold text-[#7A4D00]' : 'text-muted-foreground'">{{ note(b).text }}</p>
              <p v-if="payError && payingId === b.id" class="mt-1 text-[13px] font-bold text-destructive" role="alert">{{ payError }}</p>
            </div>

            <div class="right flex gap-2.5">
              <StatusChip :status="billingChip(b)" size="sm" />
              <ActionButton
                v-if="expiredByClock(b)"
                kind="ghost" class="w-[148px] text-[14px]" disabled
              >
                更新中
              </ActionButton>
              <ActionButton
                v-else-if="'pay' in action(b)"
                kind="book" class="w-[148px] text-[14px]"
                :disabled="paying" @click="pay(b)"
              >
                {{ paying && payingId === b.id ? '前往付款中…' : '前往付款' }}
              </ActionButton>
              <ActionButton
                v-else
                :kind="action(b).urgent ? 'primary' : 'ghost'" class="w-[148px] text-[14px]"
                :to="(action(b) as { to: string }).to"
              >
                {{ action(b).label }}
              </ActionButton>
            </div>
          </article>
        </li>
      </ul>

      <!-- 沒有資料：只寫一句沒有東西（12/06 使用者要求拿掉下面的說明） -->
      <AppPanel v-else-if="!(tab === 'refund' && extras.length)" body="white" class="text-center">
        <template v-if="tab === 'pay'">
          <p class="text-[17px] font-bold">沒有要付款的預約</p>
          <ActionButton kind="book" class="mx-auto mt-4 w-[140px]" to="/">去預約場地</ActionButton>
        </template>
        <template v-else>
          <p class="text-[17px] font-bold">沒有退款的預約</p>
        </template>
      </AppPanel>
    </div>
  </main>
</template>

<style scoped>
/* 一筆預約：電腦是「日期｜內容｜狀態與按鈕」三欄；手機把狀態與按鈕移到下面一整列，左右分開（同我的預約） */
.item { grid-template-columns: 92px 1fr auto; }
.right { flex-direction: column; align-items: flex-end; }
@media (max-width: 767px) {
  .item { grid-template-columns: 72px 1fr; }
  .right { grid-column: 1 / -1; flex-direction: row; justify-content: space-between; align-items: center; }
}
</style>
