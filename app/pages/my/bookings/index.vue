<script setup lang="ts">
// 我的預約（設計稿 docs/設計稿/我的預約.html、功能清單 B3）。
// 12/07 使用者改：只放成立的預約。「正在進行」＝已付款、場次還沒結束；「已完成」＝已付款、沒有退款、場次結束了。
// 待付款、付款確認中、取消、退款都在「付／退款」（/my/payments）；沒付款就結束的哪裡都不列。
// 可以依場地、月份篩選（兩區各只有一種狀態，不用狀態篩選）；點一筆進預約明細；還能取消的，列表上直接有「取消預約」（12/23，每一張訂單各自取消）。
//
// 目前看哪一區、篩選條件、第幾頁都放在網址（?section=done&venue_id=…）：
// 重新整理、按上一頁、把網址傳給自己另一台裝置，看到的都是同一個畫面。
import type { BookingList } from '#shared/types/booking'
import type { BookingSection } from '#shared/utils/bookingSection'
import { formatHour } from '#shared/utils/slot'

definePageMeta({ middleware: 'member' })
useHead({ title: '我的預約' })

const route = useRoute()
const one = (v: unknown) => (typeof v === 'string' ? v : '')

const section = computed<BookingSection>(() => (route.query.section === 'done' ? 'done' : 'active'))
// 送給後端的查詢條件，跟著網址變
const query = computed(() => ({
  section: section.value,
  venue_id: one(route.query.venue_id) || undefined,
  month: one(route.query.month) || undefined,
  page: one(route.query.page) || undefined,
}))
// 讀取失敗時顯示錯誤和「重新讀取」，不要顯示「目前沒有正在進行的預約」讓顧客以為預約不見了（12/07 問題盤點，R5-05 的這一頁）
const { data, error, refresh } = await useFetch<BookingList>('/api/bookings', { query })

/** 改網址上的條件。換區、換篩選都回到第 1 頁 */
function go(patch: Record<string, string | undefined>) {
  const next: Record<string, string> = {}
  for (const [k, v] of Object.entries({ ...query.value, page: undefined, ...patch })) {
    if (v && !(k === 'section' && v === 'active')) next[k] = v
  }
  return navigateTo({ path: '/my/bookings', query: next })
}

const switchSection = (s: BookingSection) => go({ section: s })

const TABS: { key: BookingSection, label: string }[] = [{ key: 'active', label: '正在進行' }, { key: 'done', label: '已完成' }]
const hasFilter = computed(() => !!(query.value.venue_id || query.value.month))
const pages = computed(() => Math.max(1, Math.ceil((data.value?.total ?? 0) / (data.value?.page_size ?? 20))))

/** 2026-11 → 2026 年 11 月 */
const monthLabel = (m: string) => `${m.slice(0, 4)} 年 ${Number(m.slice(5))} 月`

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']
function dateParts(date: string) {
  const [, m, d] = date.split('-').map(Number)
  return { month: `${m} 月`, day: d, weekday: `週${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]}` }
}

</script>

<template>
  <main class="mx-auto w-[min(860px,100%-32px)] pb-20">
    <PageHead
      title="我的預約"
      :description="section === 'active' ? '已付款、還沒打的場次，最近的在最上面。待付款、取消與退款在「付／退款」。' : '已經打完的場次，最新的在最上面；只能查看。'"
      :crumbs="[{ label: '首頁', to: '/' }, { label: '我的預約' }]"
    />

    <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <!-- 兩區的切換。數字是這一區全部有幾筆，不跟著篩選變 -->
      <SegmentTabs :tabs="TABS" :active="section" label="預約分區" panel-id="booking-panel" @select="switchSection">
        <template #default="{ tab }">{{ tab.label }}（{{ data?.counts[tab.key] ?? 0 }}）</template>
      </SegmentTabs>

      <!-- 篩選：改了就查 -->
      <div class="filters flex flex-wrap gap-2" role="group" aria-label="篩選預約">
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

    <!-- 分頁籤對應的內容區：列表、沒有資料的說明、頁碼。
         tabindex="0"：內容區裡可能沒有能按的東西（例如「還沒有已完成的預約」），用 Tab 也要能進來讀 -->
    <div
      id="booking-panel" role="tabpanel" tabindex="0" :aria-labelledby="tabId('booking-panel', section)"
      class="rounded-2xl focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-ring"
    >
    <NoticeBox v-if="error" tone="error" :class="data?.items.length && 'mb-4'">
      {{ data?.items.length ? '更新失敗，下面是上一次讀到的資料。' : '讀不到你的預約，請稍後再試一次。' }}
      <button type="button" class="ml-2 inline-flex min-h-11 cursor-pointer items-center font-bold text-primary underline" @click="refresh()">重新讀取</button>
    </NoticeBox>
    <ul v-if="data?.items.length" class="grid gap-3.5" :aria-label="section === 'active' ? '正在進行的預約' : '已完成的預約'">
      <li
        v-for="b in data.items"
        :key="b.id"
        class="flex flex-col rounded-2xl border border-border bg-card shadow-sm transition-[border-color,box-shadow] hover:border-primary hover:shadow-panel md:flex-row md:items-center"
      >
        <NuxtLink
          :to="`/my/bookings/${b.id}`"
          class="item grid min-w-0 flex-1 items-center gap-x-[18px] gap-y-3 rounded-2xl px-[18px] py-4 text-foreground no-underline
                 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <div class="rounded-md border border-border bg-soft py-2 text-center leading-[1.15]">
            <small class="block text-[12px] text-muted-foreground">{{ dateParts(b.date).month }}</small>
            <b class="block font-num text-[28px] font-bold tabular-nums">{{ dateParts(b.date).day }}</b>
            <small class="block text-[12px] text-muted-foreground">{{ dateParts(b.date).weekday }}</small>
          </div>

          <div class="min-w-0">
            <h2 class="truncate text-[17px] font-bold">{{ b.venue.name }}</h2>
            <p class="text-[13.5px] text-muted-foreground">{{ formatHour(b.start_hour) }}–{{ formatHour(b.start_hour + b.hours) }}・${{ b.amount.toLocaleString('en-US') }}</p>
          </div>

          <!-- 右邊：狀態（已付款／已完成）。這一塊都是連到明細的連結 -->
          <div class="right flex gap-2.5">
            <StatusChip :status="b.status" size="sm" />
          </div>
        </NuxtLink>
        <!-- 每一張訂單各自取消（12/23）。報讀軟體念得出是哪一筆 -->
        <div v-if="b.can_cancel" class="px-[18px] pb-4 md:py-4 md:pl-0">
          <ActionButton
            kind="ghost" class="w-full md:w-[var(--btn-w)]" :to="`/my/bookings/${b.id}/cancel`"
            :aria-label="`取消預約 ${b.venue.name} ${dateParts(b.date).month} ${dateParts(b.date).day} 日 ${formatHour(b.start_hour)}`"
          >取消預約</ActionButton>
        </div>
      </li>
    </ul>

    <!-- 沒有資料：說明為什麼是空的、接下來可以做什麼 -->
    <AppPanel v-else-if="!error" body="white" class="text-center">
      <template v-if="hasFilter">
        <p class="text-[17px] font-bold">沒有符合條件的預約</p>
        <p class="mt-1.5 text-muted-foreground">換一個場地或月份，或清除篩選看全部。</p>
        <ActionButton kind="ghost" class="mx-auto mt-4 w-[140px]" @click="go({ venue_id: undefined, month: undefined })">清除篩選</ActionButton>
      </template>
      <template v-else-if="section === 'active'">
        <p class="text-[17px] font-bold">目前沒有正在進行的預約</p>
        <p class="mt-1.5 text-muted-foreground">到首頁看看哪些場地還有空檔。</p>
        <ActionButton kind="book" class="mx-auto mt-4 w-[140px]" to="/">去預約場地</ActionButton>
      </template>
      <template v-else>
        <p class="text-[17px] font-bold">還沒有已完成的預約</p>
        <p class="mt-1.5 text-muted-foreground">打完的場次會出現在這裡。</p>
      </template>
    </AppPanel>

    <nav v-if="pages > 1" class="mt-6 flex flex-wrap justify-center gap-1.5" aria-label="分頁">
      <button
        v-for="p in pages"
        :key="p"
        type="button"
        class="size-11 cursor-pointer rounded-md border font-bold
               focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring"
        :class="p === (data?.page ?? 1) ? 'border-primary bg-primary text-white' : 'border-border bg-card hover:border-primary'"
        :aria-current="p === (data?.page ?? 1) ? 'page' : undefined"
        :aria-label="`第 ${p} 頁`"
        @click="go({ page: p === 1 ? undefined : String(p) })"
      >
        {{ p }}
      </button>
    </nav>
    </div>
  </main>
</template>

<style scoped>
/* 篩選欄位：44px 高、固定寬，跟分區切換同一排 */
.filter {
  height: 44px; padding: 0 12px; border-radius: 10px; border: 1.5px solid var(--color-input); background: var(--color-card);
  font-weight: 700; font-size: 16px; color: var(--color-foreground); cursor: pointer; /* 下拉框維持 16px，iOS 才不會自動放大 */
}
.filter:focus-visible { outline: none; border-color: var(--color-ring); box-shadow: 0 0 0 4px color-mix(in srgb, var(--color-ring) 20%, transparent); }

/* 一筆預約：電腦是「日期｜內容｜狀態」三欄；手機把狀態移到下面一整列，左右分開 */
.item { grid-template-columns: 92px 1fr auto; }
.right { flex-direction: column; align-items: flex-end; }
@media (max-width: 767px) {
  /* 手機：場地、月份各半，撐滿寬度 */
  .filters { display: grid; grid-template-columns: 1fr 1fr; width: 100%; }
  .filters .filter { width: 100%; }
  .item { grid-template-columns: 72px 1fr; }
  .right { grid-column: 1 / -1; flex-direction: row; justify-content: space-between; align-items: center; }
}
</style>
