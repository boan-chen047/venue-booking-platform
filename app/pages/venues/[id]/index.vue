<script setup lang="ts">
// 場地詳細頁（設計稿 docs/設計稿/場地詳細.html、02 場地詳細頁）。
// 從首頁「預約」進來會帶 date、hour，這裡先選好那個時段；在這頁可以換日期、選開始時間，連續時段到下一頁選。
// 11/30 起預約卡上方可以直接換日期（原本要按「看更多日期」到選時段頁才能換）。
import type { DaySlots, VenueDetail } from '#shared/types/venue'
import { dateOptions, defaultSlot, formatHour, formatSlotDate, isBookable, todayTaipei, venueRange } from '#shared/utils/slot'
import { Info } from '@lucide/vue'

// 手機、平板有固定在底部的預約列，版面會在頁尾底下留空間
definePageMeta({ bottomBar: true })

const route = useRoute()
const id = Number(route.params.id)

const { data: venue, error } = await useFetch<VenueDetail>(`/api/venues/${id}`)
if (error.value || !venue.value) throw createError(pageFailure(error.value, '找不到這個場地'))
useHead({ title: venue.value.name })

const qDate = String(route.query.date ?? '')
// 現在幾點（每 30 秒更新）：停在這頁跨過預約截止時間，時段會自己變成不能選
const now = useClock()
// 開放時間用這個場地自己的（各場地可以不同）
const open = venueRange(venue.value)
// 日期選項用打開頁面時的時間算，不跟著時鐘走：停在頁面上過了今天最後一場的截止，
// 「今天」也留在選單裡（時段會顯示已過截止），不然選中的日期從選單消失，選單會變空白
const dates = dateOptions(now.value, open)
const askDate = dates.includes(qDate) ? qDate : defaultSlot(now.value, open).date
// 查時段用的日期（queryDate）跟日期選單（pickedDate）分開：後端換了日期時只改選單，不會再多查一次同一天
const queryDate = ref(askDate)
const { data: day, status, error: slotsError, refresh: refreshSlots } = await useFetch<DaySlots>(`/api/venues/${id}/slots`, { query: { date: queryDate } })
// 後端回的日期可能跟問的不一樣（那天已經沒有能訂的時段）：畫面跟著後端的日期，日期選單也跟著改（一打開就同步）
const date = computed(() => day.value?.date ?? queryDate.value)
const pickedDate = ref(date.value)
// 顧客換日期就照新的日期查；後端換了日期、由程式改選單的那一次不再查（已經是那天的資料了）。
// 不能用「選單跟手上的資料同一天就不查」：A 換到 B、B 還沒回來又換回 A 時，手上的還是 A，會漏查，最後畫面停在 B
let syncingFromServer = false
// 查的日期本來就是這天（例如問今天、後端換成明天，顧客又選回今天）：查詢條件沒變不會自己重查，要手動再查一次，
// 不然手上一直是明天的資料，時段和「預約」會一直停在讀取中
watch(pickedDate, (d) => {
  if (syncingFromServer) syncingFromServer = false
  else if (queryDate.value === d) refreshSlots()
  else queryDate.value = d
})
watch(day, (d) => {
  if (d && d.date !== pickedDate.value) {
    syncingFromServer = true
    pickedDate.value = d.date
  }
})
const today = computed(() => date.value === todayTaipei(now.value))
// 日期選單換了、新的時段還沒讀回來：手上的還是上一天的資料，時段和「預約」先不能按，免得帶著上一天的日期過去。
// 讀取失敗（沒有資料）不算在這裡，照原本的樣子處理
const loading = computed(() => status.value === 'pending' || (!!day.value && day.value.date !== pickedDate.value))

const free = computed(() => (day.value?.slots ?? []).filter(s => s.status === 'free' && isBookable(date.value, s.hour, now.value)).map(s => s.hour))
const qHour = Number(route.query.hour)
// 日期被後端換成別天時，不預選網址帶來的那個時段（不然會選到別天的同一個時段）
const hour = ref<number | null>(date.value === qDate && free.value.includes(qHour) ? qHour : (free.value[0] ?? null))
// 換日期後：原本選的整點那天也空著就留著，不然改選那天第一個能訂的。
// 同一天、能選的時段也沒變（例如時鐘走了但沒跨過截止）就不動：顧客自己取消的選取不會被選回來
watch(() => `${date.value}:${free.value.join()}`, () => {
  const f = free.value
  if (hour.value === null || !f.includes(hour.value)) hour.value = f[0] ?? null
})
const selected = computed(() => (hour.value === null ? null : { start: hour.value, end: hour.value }))
function pick(h: number) {
  if (loading.value) return
  hour.value = hour.value === h ? null : h
}

const bookTo = computed(() => ({
  path: `/venues/${id}/book`,
  query: { date: date.value, ...(hour.value !== null && { hour: hour.value }) },
}))
</script>

<template>
  <div v-if="venue">
    <!-- 高度至少 clamp(300px,46vh,460px)；名稱很長、畫面又矮（例如橫拿手機）時跟著標題長高，標題不會被切掉 -->
    <section class="relative flex min-h-[clamp(300px,46vh,460px)] flex-col overflow-clip text-white">
      <!-- 兩張以上照片是自動輪播的幻燈片（12/01 需求方決定），一張以下照原本顯示一張 -->
      <VenuePhotoCarousel :photo-urls="venue.photo_urls" :type="venue.type" :name="venue.name" />
      <!-- 漸層和標題蓋在照片上，但不能擋住滑動照片：這兩層不接收點擊，只有麵包屑的連結可以按。
           手機版標題下面多留一點（52px），幻燈片的圓點放在這裡 -->
      <div class="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,transparent_30%,rgb(11_22_51/.8))]" />
      <div class="pointer-events-none relative z-[1] mx-auto flex w-[min(1280px,100%-32px)] md:w-[min(1280px,100%-48px)] flex-1 flex-col justify-end pt-16 pb-[52px] md:pb-[34px]">
        <nav class="pointer-events-auto self-start text-[13px] text-white/85" aria-label="麵包屑">
          <NuxtLink to="/" class="-my-1.5 inline-block py-1.5 hover:text-white">首頁</NuxtLink><span class="px-2">›</span>{{ venue.type }}
        </nav>
        <!-- 電腦版幻燈片的圓點在右下角，跟標題同一高度：兩張以上照片時標題右邊讓出圓點的寬度（每顆 44px）再多 16px，長名稱會先換行、不會被蓋住 -->
        <h1
          class="mt-1.5 font-brand text-[clamp(36px,6vw,60px)] leading-[1.1] font-extrabold tracking-[-0.75px] [overflow-wrap:anywhere]"
          :class="venue.photo_urls.length > 1 && 'md:pr-[var(--dots-room)]'"
          :style="venue.photo_urls.length > 1 ? { '--dots-room': `${venue.photo_urls.length * 44 + 16}px` } : undefined"
        >
          {{ venue.name }}
        </h1>
      </div>
    </section>

    <main class="mx-auto grid w-[min(1280px,100%-32px)] md:w-[min(1280px,100%-48px)] items-stretch gap-7 pb-[72px] lg:grid-cols-[1fr_380px]">
      <div>
        <div v-reveal class="reveal mt-7 grid grid-cols-2 rounded-lg border border-border bg-card shadow-panel md:grid-cols-3">
          <!-- 三格的值要站在同一條線上、看起來一樣大：
               數字 28px 配中文 21px（12/06 起數字字型是 Mulish）；
               每一格的值都用 .info-value，裡面有一個看不見的 28px 數字當基準，三格的文字底線才會對齊。 -->
          <div class="px-[22px] py-4">
            <p class="text-[12.5px] font-bold text-muted-foreground">類型</p>
            <p class="info-value">{{ venue.type }}</p>
          </div>
          <div class="border-l border-border px-[22px] py-4">
            <p class="text-[12.5px] font-bold text-muted-foreground">可容納人數</p>
            <p class="info-value"><span class="num">{{ venue.capacity }}</span>&nbsp;人</p>
          </div>
          <div class="col-span-2 border-t border-border px-[22px] py-4 md:col-span-1 md:border-t-0 md:border-l">
            <p class="text-[12.5px] font-bold text-muted-foreground">開放時間</p>
            <p class="info-value"><span class="num">{{ formatHour(venue.open_hour) }}–{{ formatHour(venue.close_hour) }}</span></p>
          </div>
        </div>

        <section v-if="venue.equipment.length" v-reveal class="reveal">
          <h2 class="mt-[34px] mb-3.5 text-lg font-bold">設備</h2>
          <ul class="grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-3">
            <!-- 每一項的圖示由後台挑（12/22）；沒挑的是打勾 -->
            <li v-for="e in venue.equipment" :key="e.text" :data-icon="e.icon" class="grid justify-items-center gap-2 rounded-lg border border-border bg-card px-2.5 pt-[18px] pb-3.5 text-center text-[13.5px] font-bold">
              <EquipmentIcon :icon="e.icon" class="size-[30px] text-primary" />{{ e.text }}
            </li>
          </ul>
        </section>

        <section v-if="venue.notes.length" v-reveal class="reveal">
          <h2 class="mt-[34px] mb-3.5 text-lg font-bold">注意事項</h2>
          <ul class="grid gap-3">
            <li v-for="n in venue.notes" :key="n" class="grid grid-cols-[28px_1fr] items-start gap-2.5">
              <Info class="mt-0.5 size-[22px] text-book" :stroke-width="2" />{{ n }}
            </li>
          </ul>
        </section>
      </div>

      <!-- 預約卡：電腦版在右邊；手機、平板縮成固定在底部的一列（價格＋預約） -->
      <aside
        class="fixed inset-x-0 bottom-0 z-20 flex flex-col overflow-hidden rounded-t-xl border border-border bg-card shadow-panel
               lg:static lg:mt-7 lg:rounded-lg"
      >
        <header class="hidden items-center justify-between gap-3 border-b border-border px-[22px] py-[18px] lg:flex">
          <h2 class="text-[17px] font-bold">預約這個場地</h2>
          <label class="date-select">
            <select v-model="pickedDate" aria-label="日期">
              <option v-for="d in dates" :key="d" :value="d">{{ formatSlotDate(d) }}</option>
            </select>
          </label>
        </header>
        <div class="flex flex-1 flex-col gap-4 bg-card px-4 pt-3 pb-4 lg:bg-soft lg:p-[22px]">
          <div class="hidden flex-col gap-4 lg:flex">
            <p class="text-[13px] font-bold text-muted-foreground">{{ today ? '今天還能預約的時段' : `${formatSlotDate(date)} 的時段` }}</p>
            <SlotPicker v-if="day" :day="day" :now="now" :selected="selected" :disabled="loading" compact hide-started @pick="pick" />
            <LoadFailed v-else-if="slotsError" what="這天的時段" :error="slotsError" :busy="status === 'pending'" @retry="refreshSlots()" />
            <p class="text-[13px] text-muted-foreground">下一步可以選連續時段，最多 3 小時；送出後保留 15 分鐘讓你付款。</p>
          </div>
          <div class="mt-auto flex items-center justify-between gap-3 lg:border-t lg:border-dashed lg:border-border lg:pt-4">
            <PriceTag :amount="venue.price_per_hour" />
            <ActionButton kind="book" :to="bookTo" :disabled="loading">預約</ActionButton>
          </div>
        </div>
      </aside>
    </main>
  </div>
</template>

<style scoped>
/* 預約卡上方的日期選單：跟首頁篩選欄同一種淺底加外框、右邊小箭頭 */
.date-select { position: relative; display: block; border: 1px solid var(--color-border); border-radius: var(--radius-md); background: var(--color-field); }
.date-select:focus-within { box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-ring) 35%, transparent); }
.date-select select {
  appearance: none; border: 0; background: transparent; min-height: 40px; padding: 0 34px 0 12px;
  font-weight: 600; font-size: 16px; color: var(--color-foreground); cursor: pointer; outline: none; /* 下拉框維持 16px（iOS） */
}
.date-select::after {
  content: ""; position: absolute; right: 13px; top: 50%; width: 7px; height: 7px; margin-top: -6px; pointer-events: none;
  border-right: 2px solid var(--color-muted-foreground); border-bottom: 2px solid var(--color-muted-foreground); transform: rotate(45deg);
}
/* 資訊列的值：三格（文字、數字＋單位、時間）共用，底線對齊、高度一樣 */
.info-value {
  display: flex; align-items: baseline; margin-top: 4px;
  font-size: 19px; font-weight: 800; font-family: var(--font-brand); line-height: 34px; white-space: nowrap;
}
/* 看不見的基準：每一格都放一個 28px 的數字，三格的文字底線就落在同一個位置 */
.info-value::before {
  content: "0"; width: 0; visibility: hidden;
  font-family: var(--font-num); font-size: 26px; font-weight: 800; font-variant-numeric: tabular-nums;
}
.info-value .num { font-family: var(--font-num); font-size: 26px; font-weight: 800; font-variant-numeric: tabular-nums; }
</style>
