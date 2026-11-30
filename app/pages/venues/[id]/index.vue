<script setup lang="ts">
// 場地詳細頁（設計稿 docs/設計稿/場地詳細.html、02 場地詳細頁）。
// 從首頁「預約」進來會帶 date、hour、hours，這裡先選好那個時段；在這頁只選開始時間，連續時段到下一頁選。
import type { DaySlots, VenueDetail } from '#shared/types/venue'
import { dateOptions, defaultSlot, formatHour, formatSlotDate, isBookable, todayTaipei, venueRange } from '#shared/utils/slot'
import { CircleCheck, Info, Images } from '@lucide/vue'

// 手機、平板有固定在底部的預約列，版面會在頁尾底下留空間
definePageMeta({ bottomBar: true })

const route = useRoute()
const id = Number(route.params.id)

const { data: venue, error } = await useFetch<VenueDetail>(`/api/venues/${id}`)
if (error.value || !venue.value) throw createError({ statusCode: 404, statusMessage: '找不到這個場地', fatal: true })
useHead({ title: venue.value.name })

const qDate = String(route.query.date ?? '')
// 開放時間用這個場地自己的（各場地可以不同）
const open = venueRange(venue.value)
const askDate = dateOptions(new Date(), open).includes(qDate) ? qDate : defaultSlot(new Date(), open).date
const { data: day } = await useFetch<DaySlots>(`/api/venues/${id}/slots`, { query: { date: askDate } })
// 後端回的日期可能跟問的不一樣（那天已經沒有能訂的時段）：畫面跟著後端的日期
const date = day.value?.date ?? askDate
const today = date === todayTaipei()

const free = computed(() => (day.value?.slots ?? []).filter(s => s.status === 'free' && isBookable(date, s.hour)).map(s => s.hour))
const qHour = Number(route.query.hour)
const hour = ref<number | null>(free.value.includes(qHour) ? qHour : (free.value[0] ?? null))
const selected = computed(() => (hour.value === null ? null : { start: hour.value, end: hour.value }))
function pick(h: number) { hour.value = hour.value === h ? null : h }

const bookTo = computed(() => hour.value === null ? undefined : {
  path: `/venues/${id}/book`,
  query: { date, hour: hour.value, ...(route.query.hours && { hours: String(route.query.hours) }) },
})
</script>

<template>
  <div v-if="venue">
    <section class="relative h-[clamp(300px,46vh,460px)] overflow-clip text-white">
      <VenueArt :photo-url="venue.photo_urls[0]" :type="venue.type" :alt="venue.name" fill />
      <div class="absolute inset-0 bg-[linear-gradient(180deg,transparent_35%,rgb(10_30_60/.65))]" />
      <div class="relative z-[1] mx-auto flex h-full w-[min(1200px,100%-32px)] flex-col justify-end pb-[34px]">
        <nav class="text-sm text-white/85" aria-label="麵包屑">
          <NuxtLink to="/" class="-my-1.5 inline-block py-1.5 hover:text-white">首頁</NuxtLink><span class="px-2">/</span>{{ venue.type }}
        </nav>
        <h1 class="mt-1.5 origin-left -skew-x-[8deg] text-[clamp(36px,6vw,64px)] leading-[1.1] font-black">{{ venue.name }}</h1>
        <button
          v-if="venue.photo_urls.length > 1"
          type="button"
          class="absolute top-4 right-0 flex h-10 items-center gap-2 rounded-full bg-white/20 px-3.5 font-bold backdrop-blur md:top-auto md:bottom-[34px]"
        >
          <Images class="size-[18px]" />{{ venue.photo_urls.length }} 張照片
        </button>
      </div>
    </section>

    <main class="mx-auto grid w-[min(1200px,100%-32px)] items-stretch gap-7 pb-[72px] lg:grid-cols-[1fr_380px]">
      <div>
        <div v-reveal class="reveal mt-7 grid grid-cols-2 rounded-lg border border-border bg-card shadow-panel md:grid-cols-3">
          <!-- 三格的值要站在同一條線上、看起來一樣大：
               數字用窄體字（Barlow Condensed），同樣的字級看起來比中文小，所以數字 28px 配中文 21px；
               每一格的值都用 .info-value，裡面有一個看不見的 28px 數字當基準，三格的文字底線才會對齊。 -->
          <div class="px-[22px] py-4">
            <p class="text-[13.5px] font-bold text-muted-foreground">類型</p>
            <p class="info-value">{{ venue.type }}</p>
          </div>
          <div class="border-l border-border px-[22px] py-4">
            <p class="text-[13.5px] font-bold text-muted-foreground">可容納人數</p>
            <p class="info-value"><span class="num">{{ venue.capacity }}</span>&nbsp;人</p>
          </div>
          <div class="col-span-2 border-t border-border px-[22px] py-4 md:col-span-1 md:border-t-0 md:border-l">
            <p class="text-[13.5px] font-bold text-muted-foreground">開放時間</p>
            <p class="info-value"><span class="num">{{ formatHour(venue.open_hour) }}–{{ formatHour(venue.close_hour) }}</span></p>
          </div>
        </div>

        <section v-if="venue.equipment.length" v-reveal class="reveal">
          <h2 class="mt-[34px] mb-3.5 text-xl font-black">設備</h2>
          <ul class="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-3">
            <li v-for="e in venue.equipment" :key="e" class="grid justify-items-center gap-2 rounded-[14px] border border-border bg-card px-2.5 pt-[18px] pb-3.5 text-center text-[14.5px] font-bold">
              <CircleCheck class="size-[30px] text-primary" :stroke-width="1.8" />{{ e }}
            </li>
          </ul>
        </section>

        <section v-if="venue.notes.length" v-reveal class="reveal">
          <h2 class="mt-[34px] mb-3.5 text-xl font-black">注意事項</h2>
          <ul class="grid gap-3">
            <li v-for="n in venue.notes" :key="n" class="grid grid-cols-[28px_1fr] items-start gap-2.5">
              <Info class="mt-0.5 size-[22px] text-spark" :stroke-width="2" />{{ n }}
            </li>
          </ul>
        </section>
      </div>

      <!-- 預約卡：電腦版在右邊；手機、平板縮成固定在底部的一列（價格＋預約） -->
      <aside
        class="fixed inset-x-0 bottom-0 z-20 flex flex-col overflow-hidden rounded-t-[18px] border border-border bg-card shadow-panel
               lg:static lg:mt-7 lg:rounded-lg"
      >
        <header class="hidden items-center justify-between gap-3 border-b border-border px-[22px] py-[18px] lg:flex">
          <h2 class="text-lg font-black">預約這個場地</h2>
          <span class="text-sm text-muted-foreground">{{ formatSlotDate(date) }}</span>
        </header>
        <div class="flex flex-1 flex-col gap-4 bg-card px-4 pt-3 pb-4 lg:bg-soft lg:p-[22px]">
          <div class="hidden flex-col gap-4 lg:flex">
            <p class="text-sm font-bold text-muted-foreground">{{ today ? '今天還能預約的時段' : `${formatSlotDate(date)} 的時段` }}</p>
            <SlotPicker v-if="day" :day="day" :selected="selected" compact hide-started @pick="pick" />
            <NuxtLink :to="{ path: `/venues/${id}/book`, query: { date } }" class="text-[14.5px] font-bold text-primary hover:text-[#0A5EB8]">看更多日期 ›</NuxtLink>
            <p class="text-sm text-muted-foreground">下一步可以選連續時段，最多 3 小時；送出後保留 15 分鐘讓你付款。</p>
          </div>
          <div class="mt-auto flex items-center justify-between gap-3 lg:border-t lg:border-dashed lg:border-border lg:pt-4">
            <PriceTag :amount="venue.price_per_hour" />
            <ActionButton kind="book" :to="bookTo ?? { path: `/venues/${id}/book`, query: { date } }">預約</ActionButton>
          </div>
        </div>
      </aside>
    </main>
  </div>
</template>

<style scoped>
/* 資訊列的值：三格（文字、數字＋單位、時間）共用，底線對齊、高度一樣 */
.info-value {
  display: flex; align-items: baseline; margin-top: 4px;
  font-size: 21px; font-weight: 900; line-height: 34px; white-space: nowrap;
}
/* 看不見的基準：每一格都放一個 28px 的數字，三格的文字底線就落在同一個位置 */
.info-value::before {
  content: "0"; width: 0; visibility: hidden;
  font-family: var(--font-num); font-size: 28px; font-style: italic; font-weight: 800;
}
.info-value .num { font-family: var(--font-num); font-size: 28px; font-style: italic; font-weight: 800; }
</style>
