<script setup lang="ts">
// 首頁（04 第六章（二）；12/06 起畫面照 Stitch 設計稿「顧客端首頁 — 場地探索與預約」）。
// 內容都來自 GET /api/venues、GET /api/announcements、GET /api/stats/today，後端讀 Supabase。
import type { Filters } from '~/components/FilterFields.vue'
import type { Announcement, TodayStats, VenueQuery } from '#shared/types/venue'
import { DEFAULT_RANGE, dateOptions, defaultSlot, formatHour, formatSlotDate } from '#shared/utils/slot'
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { SlidersHorizontal, Zap } from '@lucide/vue'
import { useDocumentVisibility, useIntervalFn, useMediaQuery } from '@vueuse/core'

useHead({ title: '場地預約' })

const { data: announcements } = await useFetch('/api/announcements', { default: () => [] })

// 大標旁的「今日場況」（真實數字，12/06 使用者決定）。跟公告一樣每分鐘重讀；讀不到就不顯示，不影響找場地
const { data: stats } = await useFetch<TodayStats>('/api/stats/today')
let statsRound = 0
async function reloadStats() {
  const round = ++statsRound
  try {
    const s = await $fetch<TodayStats>('/api/stats/today')
    if (round === statsRound) stats.value = s // 登出前發的、比較晚回來的舊結果不要
  }
  catch { /* 讀不到就留著原本的 */ }
}
// 「我今天的場次」只算自己的：在首頁登出時馬上歸零，再重讀一次
const { me } = useMe()
watch(() => me.value?.id, () => {
  if (stats.value) stats.value = { ...stats.value, booked_count: 0 }
  reloadStats()
})
// 公告有顯示期間：停在首頁時每分鐘重讀一次（到期的拿掉、新開始的加上），切回這個分頁時也馬上重讀。
// 自己用 $fetch 讀、成功才換掉：useFetch 的 refresh 失敗會把資料清空，網路一斷公告就整條不見
// 每一次重讀都編號，只採用比上一次換上去的還新的結果：比較早發、比較晚回來的舊結果不能把已經到期的公告又加回去；
// 比較新的那次失敗了，比較早的成功結果還是可以用
let announcementRound = 0
let appliedRound = 0
async function reloadAnnouncements() {
  const round = ++announcementRound
  try {
    const items = await $fetch<Announcement[]>('/api/announcements')
    if (round > appliedRound) {
      appliedRound = round
      announcements.value = items
    }
  }
  catch { /* 讀不到就先留著原本的，下一分鐘再試 */ }
}

// 目前套用的條件；一開始都不帶，後端回「下一個還能預約的時段」
const applied = ref<VenueQuery>({})
const { data, refresh, error } = await useFetch('/api/venues', { query: applied })
// 每 3 秒自動重讀時偶爾失敗，useFetch 會把資料清掉、卡片整片消失：條件沒換的話留著上一次的，上面說明一下。
// 換了條件還讀不到，就不能拿舊時段的卡片充數，照樣顯示「暫時讀不到」（12/22 專案檢查）
const last = shallowRef({ data: data.value, query: applied.value })
watch(data, (v) => { if (v) last.value = { data: v, query: applied.value } })
const cards = computed(() => data.value ?? (last.value.query === applied.value ? last.value.data : null))
// 所有啟用場地的開放時間（各場地可以不同），時段選單只列至少一個場地有開的整點
// 場地類型和開放時間跟查詢條件無關，讀取失敗時一律用上一次讀到的：不然類型的選項會消失、選好的時間可能被改掉（12/23 專案檢查）
const base = computed(() => data.value ?? last.value.data)
const types = computed(() => base.value?.types ?? [])
const ranges = computed(() => base.value?.ranges ?? [DEFAULT_RANGE])

// 選擇器的條件，從後端回的時段開始
const toFilters = (q: VenueQuery = {}): Filters => {
  const slot = data.value?.slot ?? defaultSlot(new Date(), ranges.value)
  return { date: slot.date, hour: slot.hour, type: q.type ?? '', capacity: q.capacity ?? 0, availableOnly: q.available_only ?? false }
}
const toQuery = (f: Filters): VenueQuery => ({
  date: f.date, hour: f.hour,
  ...(f.type && { type: f.type }), ...(f.capacity && { capacity: f.capacity }), ...(f.availableOnly && { available_only: true }),
})
const filters = ref<Filters>(toFilters())
const dates = computed(() => dateOptions(new Date(), ranges.value))

// 審查報告 L7（11/27 決定）：選的時段過了預約截止，後端會改用下一個還能預約的時段算卡片狀態。
// 選擇器跟著改成後端實際用的時段，並說明為什麼變了；顧客自己再改選條件，說明就拿掉
const slotNotice = ref<string | null>(null)
let syncingFromServer = false

// 電腦版：選擇器排一排，改了就查
watch(filters, (f) => {
  if (syncingFromServer) syncingFromServer = false
  else slotNotice.value = null
  applied.value = toQuery(f)
}, { deep: true })

// 一開始沒帶條件、或定時重新查詢時後端換了預設時段，也要跟著同步（不顯示提示）
watch(() => data.value?.slot, (slot) => {
  if (!slot) return
  const f = filters.value
  if (slot.date === f.date && slot.hour === f.hour) return
  const asked = applied.value
  if (asked.date !== undefined && asked.hour !== undefined) {
    const sameDay = slot.date === asked.date
    const from = sameDay ? formatHour(Number(asked.hour)) : `${formatSlotDate(asked.date)} ${formatHour(Number(asked.hour))}`
    const to = sameDay ? formatHour(slot.hour) : `${formatSlotDate(slot.date)} ${formatHour(slot.hour)}`
    slotNotice.value = `${from} 已經不能預約（過了預約截止時間，或不在場地的開放時間內），改顯示 ${to}。`
  }
  syncingFromServer = true
  filters.value = { ...f, date: slot.date, hour: slot.hour }
})

// 手機、平板：收在「篩選」按鈕，面板裡改完按「套用」才查（一次改好幾個欄位時卡片不會一直跳）
const sheetOpen = ref(false)
// 平板開著篩選面板轉成橫的、寬到變成電腦版：面板和「篩選」按鈕都會藏起來，但遮罩還在、畫面不能點。
// 這時直接關掉面板，改用電腦版那一排篩選
const isDesktop = useMediaQuery('(min-width: 64rem)') // 跟 Tailwind 的 lg: 同一個斷點
watch(isDesktop, (d) => { if (d) sheetOpen.value = false })
const draft = ref<Filters>(toFilters())
watch(sheetOpen, open => { if (open) draft.value = { ...filters.value } })
function applySheet() {
  filters.value = { ...draft.value }
  sheetOpen.value = false
}
function clearSheet() {
  const s = defaultSlot(new Date(), ranges.value)
  draft.value = { date: s.date, hour: s.hour, type: '', capacity: 0, availableOnly: false }
}

const summary = computed(() => {
  const f = filters.value
  return {
    when: `${formatSlotDate(f.date)} ${formatHour(f.hour)}`,
    what: `${f.type || '全部類型'}・${f.capacity ? `${f.capacity} 人以上` : '人數不限'}${f.availableOnly ? '・只看空閒' : ''}`,
  }
})

// 卡片狀態每 3 秒重新查一次（API-Q2）；切到別的分頁時不查。
// dedupe: 'defer'：上一次還沒回來就等它，不要取消重發。網路慢、每次要 4 秒才回來時，
// 預設的「取消上一次」會讓每一次都在拿到資料前被取消，畫面就一直停在舊的狀態。
// 顧客自己改篩選條件時照樣馬上用新條件查（那是 useFetch 自己發的，不經過這裡）
const visibility = useDocumentVisibility()
useIntervalFn(() => { if (visibility.value === 'visible') refresh({ dedupe: 'defer' }) }, 3000)
useIntervalFn(() => { if (visibility.value === 'visible') { reloadAnnouncements(); reloadStats() } }, 60_000)
watch(visibility, (v) => { if (v === 'visible') { reloadAnnouncements(); reloadStats() } })

// 場地類型的快速切換（設計稿的類型小標籤）：跟篩選欄位的「場地類型」是同一個條件，點了馬上查
const typeChips = computed(() => ['', ...types.value])
function pickType(t: string) {
  if (filters.value.type !== t) filters.value = { ...filters.value, type: t }
}
</script>

<template>
  <div>
    <AnnouncementTicker :items="announcements" />

    <!-- 主視覺：深藍底＋羽球照片（設計稿的圖，存在 public/images），左邊大標、右邊今日場況 -->
    <section class="relative overflow-clip bg-navy text-navy-foreground">
      <img src="/images/hero-badminton.jpg" alt="" class="absolute inset-0 size-full object-cover opacity-45" aria-hidden="true">
      <div class="absolute inset-0 bg-navy/65" />
      <div class="relative mx-auto flex w-[min(1280px,100%-32px)] flex-col justify-between gap-8 pt-10 pb-14 md:w-[min(1280px,100%-48px)] md:pt-12 md:pb-16 lg:flex-row lg:items-end">
        <div class="grid max-w-2xl gap-4">
          <p v-if="stats" class="inline-flex items-center gap-2 justify-self-start rounded-full bg-volt px-3 py-1 text-[13px] font-semibold text-volt-foreground tabular-nums">
            <Zap class="size-4" aria-hidden="true" />{{ stats.open_slots ? `今日尚有 ${stats.open_slots} 個時段可預約` : '今天沒有可預約的時段了' }}
          </p>
          <h1 class="font-brand text-[30px] leading-[38px] font-extrabold tracking-[-0.5px] text-balance md:text-[48px] md:leading-[60px] md:tracking-[-0.75px]">找個空場，今天就上場開打！</h1>
          <p class="max-w-prose text-[17px] leading-7 opacity-90">免繁瑣申請，選好日期與時段即時鎖定場地。揪上球友，享受每一場揮汗對決的快感。</p>
        </div>
        <!-- 今日場況：都是資料庫算的真實數字（GET /api/stats/today）；近 30 天沒有預約就不顯示熱門時段 -->
        <div v-if="stats" class="flex shrink-0 items-center gap-6 self-start rounded-lg bg-card p-6 text-foreground shadow-panel lg:self-auto">
          <p class="grid">
            <span class="text-[13px] font-semibold text-muted-foreground">我今天的場次</span>
            <span class="font-num text-[30px] leading-10 font-extrabold text-primary tabular-nums md:text-[36px] md:leading-[48px]">{{ stats.booked_count }} 場</span>
          </p>
          <template v-if="stats.peak">
            <span class="h-10 w-px bg-border" aria-hidden="true" />
            <p class="grid">
              <span class="text-[13px] font-semibold text-muted-foreground">熱門時段（近 30 天）</span>
              <span class="font-num text-[22px] leading-9 font-bold text-book tabular-nums md:text-[26px]">{{ formatHour(stats.peak.start) }}–{{ formatHour(stats.peak.end) }}</span>
            </p>
          </template>
        </div>
      </div>
    </section>

    <!-- 篩選：白色卡片往上疊在主視覺上（設計稿 -mt-6） -->
    <section class="relative z-[1] mx-auto -mt-6 w-[min(1280px,100%-32px)] md:w-[min(1280px,100%-48px)]">
      <div class="grid gap-4 rounded-lg border border-border bg-card p-4 shadow-panel md:p-6">
        <!-- 電腦版：直接排一排 -->
        <div class="hidden lg:block">
          <FilterFields v-model="filters" :types="types" :dates="dates" :ranges="ranges" aria-label="篩選場地" />
        </div>

        <!-- 手機、平板：目前條件＋「篩選」按鈕。
             按鈕用 SheetTrigger 包起來：面板關掉（按 Esc、按套用）時，焦點會回到這個按鈕，用鍵盤的人不用重新找 -->
        <Sheet v-model:open="sheetOpen">
          <div class="flex gap-2.5 lg:hidden">
            <div class="min-w-0 flex-1 rounded-md border border-border bg-field px-3.5 py-2">
              <b class="block truncate font-semibold">{{ summary.when }}</b>
              <span class="block truncate text-[12px] text-muted-foreground">{{ summary.what }}</span>
            </div>
            <SheetTrigger as-child>
              <button
                type="button"
                class="flex min-w-[92px] flex-none cursor-pointer items-center justify-center gap-1.5 rounded-md bg-primary font-semibold text-primary-foreground hover:bg-primary-hover"
              >
                <SlidersHorizontal class="size-[18px]" />篩選
              </button>
            </SheetTrigger>
          </div>

          <!-- 最高到畫面高度：手機橫拿、畫面放大時，標題和「套用」固定在上下，中間的欄位自己捲動，不會被切到畫面外 -->
          <SheetContent side="bottom" class="max-h-[calc(100dvh-12px)] gap-0 rounded-t-xl border-0 bg-card px-4 pt-2.5 pb-[22px] lg:hidden">
            <div class="mx-auto mb-3 h-[5px] w-11 flex-none rounded-[3px] bg-border" />
            <div class="mb-3 flex flex-none items-center gap-3 pr-10">
              <SheetTitle class="flex-1 font-brand text-[20px] font-bold">篩選</SheetTitle>
              <button type="button" class="min-h-11 cursor-pointer font-semibold text-primary" @click="clearSheet">清除</button>
            </div>
            <SheetDescription class="sr-only">選好條件後按套用</SheetDescription>
            <!-- -mx／px、-my／py：留出欄位外框的焦點光暈，捲動區不會把它切掉 -->
            <div class="-mx-1 -my-1 min-h-0 flex-1 overflow-y-auto px-1 py-1">
              <FilterFields v-model="draft" :types="types" :dates="dates" :ranges="ranges" layout="sheet" />
            </div>
            <button type="button" class="mt-4 h-12 w-full flex-none cursor-pointer rounded-md bg-primary text-[16px] font-semibold text-primary-foreground" @click="applySheet">套用</button>
          </SheetContent>
        </Sheet>

        <!-- 場地類型小標籤：點了直接換類型（跟上面的「場地類型」同一個條件）；手機一排放不下可以左右滑 -->
        <div class="-mx-1 flex gap-2 overflow-x-auto border-t border-border px-1 pt-4 pb-0.5" role="group" aria-label="依場地類型快速篩選">
          <button
            v-for="t in typeChips"
            :key="t"
            type="button"
            :aria-pressed="filters.type === t"
            class="inline-flex h-11 shrink-0 cursor-pointer items-center rounded-full px-4 text-[13px] font-semibold whitespace-nowrap transition-colors"
            :class="filters.type === t ? 'bg-primary text-primary-foreground' : 'border border-border bg-card text-foreground hover:border-primary'"
            @click="pickType(t)"
          >
            {{ t || '全部場地' }}<template v-if="filters.type === t && cards">（{{ cards.venues.length }}）</template>
          </button>
        </div>
      </div>

      <!-- 選的時段過了預約截止，改顯示下一個時段（審查報告 L7） -->
      <NoticeBox v-if="slotNotice" tone="warn" class="mt-3">{{ slotNotice }}</NoticeBox>
    </section>

    <main class="mx-auto w-[min(1280px,100%-32px)] pt-10 pb-16 md:w-[min(1280px,100%-48px)] md:pt-12 md:pb-24">
      <div class="mb-6 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 class="font-brand text-[22px] leading-8 font-bold md:text-[26px] md:leading-9">{{ summary.when }} 即時場況</h2>
        <p class="text-muted-foreground">每筆預約最多連續 3 小時・送出後保留 15 分鐘付款</p>
      </div>
      <NoticeBox v-if="error && cards?.venues.length" tone="warn" class="mb-4">暫時讀不到最新的場況，下面是上一次讀到的，會自動再試。</NoticeBox>
      <div v-if="cards?.venues.length" class="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
        <VenueCard v-for="v in cards.venues" :key="v.id" :venue="v" :time-slot="cards.slot" />
      </div>
      <!-- 場地 API 失敗（例如資料庫連不上）：不能一片空白（11/27 決定的文字） -->
      <AppPanel v-else-if="error" title="暫時讀不到場地資料" body="white">
        <p class="text-muted-foreground">請稍後再試一次。</p>
        <ActionButton kind="primary" class="mt-4" @click="refresh()">重新載入</ActionButton>
      </AppPanel>
      <AppPanel v-else-if="data" title="沒有符合條件的場地" body="white">
        <p class="text-muted-foreground">換個時段，或把「只看空閒」、場地類型、人數的條件拿掉看看。</p>
      </AppPanel>
    </main>
  </div>
</template>
