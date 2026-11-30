<script setup lang="ts">
// 首頁（04 第六章（二）、設計稿 docs/設計稿/首頁設計稿.html）。
// 內容都來自 GET /api/venues、GET /api/announcements，後端讀 Supabase。
import type { Filters } from '~/components/FilterFields.vue'
import type { VenueQuery } from '#shared/types/venue'
import { DEFAULT_RANGE, dateOptions, defaultSlot, formatHour, formatSlotDate } from '#shared/utils/slot'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { SlidersHorizontal } from '@lucide/vue'
import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'

useHead({ title: '場地預約' })

const { data: announcements } = await useFetch('/api/announcements', { default: () => [] })

// 目前套用的條件；一開始都不帶，後端回「下一個還能預約的時段」
const applied = ref<VenueQuery>({})
const { data, refresh, error } = await useFetch('/api/venues', { query: applied })
// 所有啟用場地的開放時間（各場地可以不同），時段選單只列至少一個場地有開的整點
const ranges = computed(() => data.value?.ranges ?? [DEFAULT_RANGE])

// 選擇器的條件，從後端回的時段開始
const toFilters = (q: VenueQuery = {}): Filters => {
  const slot = data.value?.slot ?? defaultSlot(new Date(), ranges.value)
  return { date: slot.date, hour: slot.hour, hours: slot.hours, type: q.type ?? '', capacity: q.capacity ?? 0, availableOnly: q.available_only ?? false }
}
const toQuery = (f: Filters): VenueQuery => ({
  date: f.date, hour: f.hour, hours: f.hours,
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

// 11/30 起也比對時數：場地縮短開放時間後，後端可能只改時數（例如 19:00 開始只剩 1 小時能訂）。
// 一開始沒帶條件、或定時重新查詢時後端換了預設時段，也要跟著同步（不顯示提示）
watch(() => data.value?.slot, (slot) => {
  if (!slot) return
  const f = filters.value
  if (slot.date === f.date && slot.hour === f.hour && slot.hours === f.hours) return
  const asked = applied.value
  if (asked.date !== undefined && asked.hour !== undefined) {
    const askedHours = Number(asked.hours ?? 1)
    if (slot.date === asked.date && slot.hour === Number(asked.hour)) {
      slotNotice.value = `${formatHour(slot.hour)} 起沒有場地能連續訂 ${askedHours} 小時，改成 ${slot.hours} 小時。`
    }
    else {
      const sameDay = slot.date === asked.date
      const from = sameDay ? formatHour(Number(asked.hour)) : `${formatSlotDate(asked.date)} ${formatHour(Number(asked.hour))}`
      const to = sameDay ? formatHour(slot.hour) : `${formatSlotDate(slot.date)} ${formatHour(slot.hour)}`
      slotNotice.value = `${from} 已經不能預約（過了預約截止時間，或不在場地的開放時間內），改顯示 ${to}。`
    }
  }
  syncingFromServer = true
  filters.value = { ...f, date: slot.date, hour: slot.hour, hours: slot.hours }
})

// 手機、平板：收在「篩選」按鈕，面板裡改完按「套用」才查（一次改好幾個欄位時卡片不會一直跳）
const sheetOpen = ref(false)
const draft = ref<Filters>(toFilters())
watch(sheetOpen, open => { if (open) draft.value = { ...filters.value } })
function applySheet() {
  filters.value = { ...draft.value }
  sheetOpen.value = false
}
function clearSheet() {
  const s = defaultSlot(new Date(), ranges.value)
  draft.value = { date: s.date, hour: s.hour, hours: s.hours, type: '', capacity: 0, availableOnly: false }
}

const summary = computed(() => {
  const f = filters.value
  return {
    when: `${formatSlotDate(f.date)} ${formatHour(f.hour)}・${f.hours} 小時`,
    what: `${f.type || '全部類型'}・${f.capacity ? `${f.capacity} 人以上` : '人數不限'}${f.availableOnly ? '・只看空閒' : ''}`,
  }
})

// 卡片狀態每 3 秒重新查一次（API-Q2）；切到別的分頁時不查
const visibility = useDocumentVisibility()
useIntervalFn(() => { if (visibility.value === 'visible') refresh() }, 3000)
</script>

<template>
  <div>
    <AnnouncementTicker :items="announcements" />

    <!-- overflow-clip 而不是 overflow-hidden：球場線比手機螢幕寬，hidden 的區塊還是會被焦點捲動帶歪，clip 不會 -->
    <section class="relative overflow-clip bg-gradient-to-br from-brand-deep to-[#1F6FC4] text-white">
      <HeroCourt />
      <div class="relative mx-auto w-[min(1200px,100%-32px)] pt-7 pb-5 md:pt-11 md:pb-7">
        <h1 class="hero-title origin-left -skew-x-[8deg] text-[clamp(34px,6vw,60px)] leading-[1.15] font-brand font-black">找個空場，<br>今天就上場</h1>
        <p class="mt-2.5 max-w-[30em] text-[15px] md:text-[17px]">選好日期和時段，馬上知道哪些場地還空著。</p>

        <!-- 電腦版：直接排一排 -->
        <div class="mt-6 hidden rounded-[16px] bg-card p-3 text-foreground shadow-[0_18px_40px_-18px_rgb(8_40_90/.45)] lg:block">
          <FilterFields v-model="filters" :types="data?.types ?? []" :dates="dates" :ranges="ranges" aria-label="篩選場地" />
        </div>

        <!-- 手機、平板：目前條件＋「篩選」按鈕 -->
        <div class="mt-5 flex gap-2.5 lg:hidden">
          <div class="min-w-0 flex-1 rounded-[14px] bg-card px-3.5 py-2 text-foreground">
            <b class="block truncate">{{ summary.when }}</b>
            <span class="block truncate text-[13px] text-muted-foreground">{{ summary.what }}</span>
          </div>
          <button
            type="button"
            class="flex min-w-[92px] flex-none cursor-pointer items-center justify-center gap-1.5 rounded-[14px] border-2 border-white bg-white/15 font-black"
            @click="sheetOpen = true"
          >
            <SlidersHorizontal class="size-[18px]" :stroke-width="2.4" />篩選
          </button>
        </div>

        <!-- 選的時段過了預約截止，改顯示下一個時段（審查報告 L7） -->
        <NoticeBox v-if="slotNotice" tone="warn" class="mt-3 text-foreground">{{ slotNotice }}</NoticeBox>
      </div>
    </section>

    <main class="mx-auto w-[min(1200px,100%-32px)] pt-6 pb-16 md:pt-10 md:pb-24">
      <div v-if="data?.venues.length" class="grid grid-cols-1 gap-[22px] md:grid-cols-2 lg:grid-cols-3">
        <VenueCard v-for="v in data.venues" :key="v.id" :venue="v" :time-slot="data.slot" />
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

    <Sheet v-model:open="sheetOpen">
      <SheetContent side="bottom" class="gap-0 rounded-t-[22px] border-0 bg-card px-4 pt-2.5 pb-[22px] lg:hidden">
        <div class="mx-auto mb-3 h-[5px] w-11 rounded-[3px] bg-border" />
        <div class="mb-3 flex items-center gap-3 pr-10">
          <SheetTitle class="flex-1 text-[19px] font-black">篩選</SheetTitle>
          <button type="button" class="min-h-11 cursor-pointer font-bold text-primary" @click="clearSheet">清除</button>
        </div>
        <SheetDescription class="sr-only">選好條件後按套用</SheetDescription>
        <FilterFields v-model="draft" :types="data?.types ?? []" :dates="dates" :ranges="ranges" layout="sheet" />
        <button type="button" class="mt-4 h-[50px] w-full cursor-pointer rounded-[14px] bg-primary text-[17px] font-black text-white" @click="applySheet">套用</button>
      </SheetContent>
    </Sheet>
  </div>
</template>

<style scoped>
.hero-title { text-shadow: 0 2px 24px rgb(0 0 0 / .12); }
</style>
