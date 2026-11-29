<script setup lang="ts">
// 我的預約（設計稿 docs/設計稿/我的預約.html、功能清單 B3）。
// 分「正在進行」「已完成」兩區，可以依狀態、場地、月份篩選；點一筆進預約明細。
// 列表、篩選、分頁、待付款的「繼續付款」。取消與退款（C2～C4，11/27 上線）在預約明細操作。
//
// 目前看哪一區、篩選條件、第幾頁都放在網址（?section=done&status=…）：
// 重新整理、按上一頁、把網址傳給自己另一台裝置，看到的都是同一個畫面。
import type { BookingList, BookingListItem } from '#shared/types/booking'
import type { BookingStatus } from '#shared/types/status'
import { SECTION_STATUSES, type BookingSection } from '#shared/utils/bookingSection'
import { formatHour } from '#shared/utils/slot'
import { useIntervalFn } from '@vueuse/core'

definePageMeta({ middleware: 'member' })
useHead({ title: '我的預約' })

const route = useRoute()
const one = (v: unknown) => (typeof v === 'string' ? v : '')

const section = computed<BookingSection>(() => (route.query.section === 'done' ? 'done' : 'active'))
// 送給後端的查詢條件，跟著網址變
const query = computed(() => ({
  section: section.value,
  status: one(route.query.status) || undefined,
  venue_id: one(route.query.venue_id) || undefined,
  month: one(route.query.month) || undefined,
  page: one(route.query.page) || undefined,
}))
const { data, refresh } = await useFetch<BookingList>('/api/bookings', { query })

/** 改網址上的條件。換區、換篩選都回到第 1 頁 */
function go(patch: Record<string, string | undefined>) {
  const next: Record<string, string> = {}
  for (const [k, v] of Object.entries({ ...query.value, page: undefined, ...patch })) {
    if (v && !(k === 'section' && v === 'active')) next[k] = v
  }
  return navigateTo({ path: '/my/bookings', query: next })
}

// 換區時狀態篩選要清掉：兩區的狀態不一樣（待付款只會在正在進行、已失效只會在已完成）
const switchSection = (s: BookingSection) => go({ section: s, status: undefined })

const STATUS_LABEL: Record<BookingStatus, string> = {
  pending: '待付款', payment_confirming: '付款確認中', paid: '已付款', cancelling: '取消中', refund_pending: '待退款',
  done: '已完成', cancelled: '已取消', expired: '已失效',
}
const statusOptions = computed(() => SECTION_STATUSES[section.value].map(s => ({ value: s, label: STATUS_LABEL[s] })))

const TABS: { key: BookingSection, label: string }[] = [{ key: 'active', label: '正在進行' }, { key: 'done', label: '已完成' }]
const hasFilter = computed(() => !!(query.value.status || query.value.venue_id || query.value.month))
const pages = computed(() => Math.max(1, Math.ceil((data.value?.total ?? 0) / (data.value?.page_size ?? 20))))

// ── 待付款的倒數 ──
// 每秒看一次現在幾點；有待付款的保留到期了就重新查一次，那一筆會移到「已完成」。
// 「現在」先用伺服器算畫面時的時間（useState 會把這個值帶給瀏覽器），瀏覽器接手後才換成自己的時間開始走；
// 兩邊第一次畫出來的分鐘數才會一樣，不會出現畫面閃一下、分鐘數跳掉的情況。
const now = useState('my-bookings-now', () => Date.now())
onMounted(() => { now.value = Date.now() })
useIntervalFn(() => {
  now.value = Date.now()
  if (data.value?.items.some(b => b.status === 'pending' && Date.parse(b.expires_at) <= now.value)) refresh()
}, 1000)
const minutesLeft = (b: BookingListItem) => Math.max(1, Math.ceil((Date.parse(b.expires_at) - now.value) / 60e3))

/** 2026-11 → 2026 年 11 月 */
const monthLabel = (m: string) => `${m.slice(0, 4)} 年 ${Number(m.slice(5))} 月`

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']
function dateParts(date: string) {
  const [, m, d] = date.split('-').map(Number)
  return { month: `${m} 月`, day: d, weekday: `週${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]}` }
}

/** 每一筆下面的一句說明：要顧客做什麼、或這筆為什麼結束 */
function note(b: BookingListItem): { text: string, tone: 'warn' | 'muted' } | null {
  switch (b.status) {
    case 'pending': return b.can_pay
      ? { text: `剩 ${minutesLeft(b)} 分鐘付款`, tone: 'warn' }
      : { text: '快到付款期限了，已經不能再進入付款頁', tone: 'warn' }
    case 'payment_confirming': return { text: '正在等綠界通知付款結果', tone: 'warn' }
    case 'refund_pending': return { text: '已收到付款，但預約沒有成立，款項會全額退還', tone: 'warn' }
    case 'cancelling':
      if (b.refund_failure === 'invalid_account') return { text: '退款失敗：帳號有誤，請修改帳戶', tone: 'warn' }
      if (b.refund_failure) return { text: '退款失敗：重新轉帳 3 次都沒有成功，請修改帳戶', tone: 'warn' }
      return { text: '取消處理中，退款成功後時段才會釋放', tone: 'warn' }
    // 已失效只講確定的事（11/29 使用者同意）：查了兩次沒查到付款，不代表一定沒扣款，所以不寫「沒有付款」。
    // 付完款才被導回、還在向綠界確認的，提醒顧客（分區照舊在「已完成」）
    case 'expired': return b.late_payment_checking
      ? { text: '付款結果確認中', tone: 'warn' }
      : { text: '預約已逾時', tone: 'muted' }
    default: return null
  }
}
</script>

<template>
  <main class="mx-auto w-[min(860px,100%-32px)] pb-20">
    <PageHead
      title="我的預約"
      :description="section === 'active' ? '正在進行的依場次時間排，最近的在最上面。' : '已經結束的預約，最新的在最上面；只能查看。'"
      :crumbs="[{ label: '首頁', to: '/' }, { label: '我的預約' }]"
    />

    <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <!-- 兩區的切換。數字是這一區全部有幾筆，不跟著篩選變 -->
      <div class="inline-flex gap-1 rounded-[14px] bg-[#E3ECF7] p-1" role="tablist" aria-label="預約分區">
        <button
          v-for="t in TABS"
          :key="t.key"
          type="button"
          role="tab"
          :aria-selected="section === t.key"
          class="h-10 w-[132px] cursor-pointer rounded-[10px] font-bold whitespace-nowrap transition-colors
                 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring"
          :class="section === t.key ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'"
          @click="switchSection(t.key)"
        >
          {{ t.label }}（{{ data?.counts[t.key] ?? 0 }}）
        </button>
      </div>

      <!-- 篩選：改了就查 -->
      <div class="filters flex flex-wrap gap-2" role="group" aria-label="篩選預約">
        <select class="filter w-[132px]" aria-label="狀態" :value="query.status ?? ''" @change="go({ status: ($event.target as HTMLSelectElement).value })">
          <option value="">全部狀態</option>
          <option v-for="o in statusOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
        <select class="filter w-[148px]" aria-label="場地" :value="query.venue_id ?? ''" @change="go({ venue_id: ($event.target as HTMLSelectElement).value })">
          <option value="">全部場地</option>
          <option v-for="v in data?.venues ?? []" :key="v.id" :value="String(v.id)">{{ v.name }}</option>
        </select>
        <!-- 月份用下拉選單，不用 <input type="month">：Firefox、Safari 電腦版不支援，會變成要自己打 2026-11 的文字框 -->
        <select class="filter w-[148px]" aria-label="月份" :value="query.month ?? ''" @change="go({ month: ($event.target as HTMLSelectElement).value })">
          <option value="">全部月份</option>
          <option v-for="m in data?.months ?? []" :key="m" :value="m">{{ monthLabel(m) }}</option>
        </select>
      </div>
    </div>

    <ul v-if="data?.items.length" class="grid gap-3.5" :aria-label="section === 'active' ? '正在進行的預約' : '已完成的預約'">
      <li v-for="b in data.items" :key="b.id">
        <NuxtLink
          :to="`/my/bookings/${b.id}`"
          class="item grid items-center gap-x-[18px] gap-y-3 rounded-2xl border border-border bg-card px-[18px] py-4 text-foreground no-underline shadow-sm
                 transition-[border-color,box-shadow] hover:border-[#AFC0D6] hover:shadow-panel
                 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <div class="rounded-md border border-border bg-soft py-2 text-center leading-[1.15]">
            <small class="block text-[12.5px] text-muted-foreground">{{ dateParts(b.date).month }}</small>
            <b class="block font-num text-[34px] italic">{{ dateParts(b.date).day }}</b>
            <small class="block text-[12.5px] text-muted-foreground">{{ dateParts(b.date).weekday }}</small>
          </div>

          <div class="min-w-0">
            <h2 class="truncate text-lg font-black">{{ b.venue.name }}</h2>
            <p class="text-[14.5px] text-muted-foreground">{{ formatHour(b.start_hour) }}–{{ formatHour(b.start_hour + b.hours) }}・${{ b.amount.toLocaleString('en-US') }}</p>
            <p v-if="note(b)" class="text-sm" :class="note(b)!.tone === 'warn' ? 'font-bold text-[#8A5600]' : 'text-muted-foreground'">{{ note(b)!.text }}</p>
          </div>

          <!-- 右邊：狀態，待付款再加「繼續付款」。整張卡片就是連到明細的連結，所以這裡的按鈕只是樣子，不另外做成按鈕 -->
          <div class="right flex gap-2.5">
            <StatusChip :status="b.status" size="sm" />
            <span
              v-if="b.status === 'pending' && b.can_pay"
              class="inline-flex h-10 w-24 items-center justify-center rounded-md bg-primary text-[15px] font-black text-white shadow-[inset_0_-3px_0_rgb(0_0_0/.18)]"
            >繼續付款</span>
          </div>
        </NuxtLink>
      </li>
    </ul>

    <!-- 沒有資料：說明為什麼是空的、接下來可以做什麼 -->
    <AppPanel v-else body="white" class="text-center">
      <template v-if="hasFilter">
        <p class="text-lg font-black">沒有符合條件的預約</p>
        <p class="mt-1.5 text-muted-foreground">換一個狀態、場地或月份，或清除篩選看全部。</p>
        <ActionButton kind="ghost" class="mx-auto mt-4 w-[140px]" @click="go({ status: undefined, venue_id: undefined, month: undefined })">清除篩選</ActionButton>
      </template>
      <template v-else-if="section === 'active'">
        <p class="text-lg font-black">目前沒有正在進行的預約</p>
        <p class="mt-1.5 text-muted-foreground">到首頁看看哪些場地還有空檔。</p>
        <ActionButton kind="book" class="mx-auto mt-4 w-[140px]" to="/">去預約場地</ActionButton>
      </template>
      <template v-else>
        <p class="text-lg font-black">還沒有已完成的預約</p>
        <p class="mt-1.5 text-muted-foreground">場次結束、取消或付款逾時的預約會出現在這裡。</p>
      </template>
    </AppPanel>

    <nav v-if="pages > 1" class="mt-6 flex flex-wrap justify-center gap-1.5" aria-label="分頁">
      <button
        v-for="p in pages"
        :key="p"
        type="button"
        class="size-11 cursor-pointer rounded-[10px] border font-bold
               focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring"
        :class="p === (data?.page ?? 1) ? 'border-primary bg-primary text-white' : 'border-border bg-card hover:border-[#AFC0D6]'"
        :aria-current="p === (data?.page ?? 1) ? 'page' : undefined"
        :aria-label="`第 ${p} 頁`"
        @click="go({ page: p === 1 ? undefined : String(p) })"
      >
        {{ p }}
      </button>
    </nav>
  </main>
</template>

<style scoped>
/* 篩選欄位：44px 高、固定寬，跟分區切換同一排 */
.filter {
  height: 44px; padding: 0 12px; border-radius: 10px; border: 1.5px solid var(--color-input); background: var(--color-card);
  font-weight: 700; font-size: 15px; color: var(--color-foreground); cursor: pointer;
}
.filter:focus-visible { outline: none; border-color: var(--color-ring); box-shadow: 0 0 0 4px color-mix(in srgb, var(--color-ring) 20%, transparent); }

/* 一筆預約：電腦是「日期｜內容｜狀態」三欄；手機把狀態移到下面一整列，左右分開 */
.item { grid-template-columns: 92px 1fr auto; }
.right { flex-direction: column; align-items: flex-end; }
@media (max-width: 767px) {
  /* 手機：狀態、場地各半，月份自己一列，都撐滿寬度，不會剩一個欄位孤零零靠左 */
  .filters { display: grid; grid-template-columns: 1fr 1fr; width: 100%; }
  .filters .filter { width: 100%; }
  .filters .filter:last-child { grid-column: 1 / -1; }
  .item { grid-template-columns: 72px 1fr; }
  .right { grid-column: 1 / -1; flex-direction: row; justify-content: space-between; align-items: center; }
}
</style>
