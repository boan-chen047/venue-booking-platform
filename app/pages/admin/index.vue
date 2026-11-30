<script setup lang="ts">
// 後台・預約總覽（設計稿 docs/設計稿/後台_預約總覽.html、功能清單 D2）。
// 一天裡所有啟用場地的時間軸：橫的是小時、直的是場地，色塊是預約或暫停開放。
// 看哪一天記在網址上（?date=2026-11-14），重新整理、傳網址給別人都是同一天。
import type { AdminOverview } from '#shared/types/admin'
import { formatHour, formatSlotDate, todayTaipei } from '#shared/utils/slot'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '預約總覽｜後台' })

const route = useRoute()
const date = computed(() => (typeof route.query.date === 'string' ? route.query.date : todayTaipei()))
const { data } = await useFetch<AdminOverview>('/api/admin/bookings', { query: { date } })

const DAY_MS = 24 * 3600e3
const shift = (days: number) => new Date(Date.parse(`${date.value}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
const go = (d: string) => navigateTo({ query: d === todayTaipei() ? {} : { date: d } })

/** 時間軸要畫哪幾個小時：所有場地裡最早開、最晚關的範圍 */
const hours = computed(() => {
  const venues = data.value?.venues ?? []
  if (!venues.length) return []
  const from = Math.min(...venues.map(v => v.open_hour))
  const to = Math.max(...venues.map(v => v.close_hour))
  return Array.from({ length: to - from }, (_, i) => from + i)
})

type Tone = 'paid' | 'hold' | 'cancel' | 'closed'
interface Block { key: string, start: number, span: number, tone: Tone, title: string }

const TONES: Record<Tone, string> = {
  paid: 'bg-free-bg text-free-fg border-free-bd',
  hold: 'bg-hold-bg text-hold-fg border-hold-bd',
  cancel: 'bg-[#FFD7BE] text-[#7A3A12] border-[#F08A4B]',
  closed: 'text-off-fg border-off-bd bg-[repeating-linear-gradient(135deg,#E1E5EC_0_8px,#D3D9E2_8px_16px)]',
}

// 待付款的剩餘時間要跟著時間走；伺服器和瀏覽器算畫面的時間差一點點，所以掛上之後才開始算，避免兩邊畫面對不上
const now = useState('admin-overview-now', () => Date.now())
onMounted(() => { now.value = Date.now() })

/** 每個場地這一天的色塊，照開始的小時分好 */
const blocks = computed(() => {
  const map = new Map<number, Map<number, Block>>()
  const put = (venueId: number, b: Block) => {
    if (!map.has(venueId)) map.set(venueId, new Map())
    map.get(venueId)!.set(b.start, b)
  }
  // 暫停開放只畫在場地目前的開放時間內（11/30：開放時間可以改了，以前設的暫停可能有一段已經在範圍外，
  // 色塊從範圍外開始的話整塊都不會畫出來）
  const hoursOf = new Map((data.value?.venues ?? []).map(v => [v.id, v]))
  for (const c of data.value?.closures ?? []) {
    const v = hoursOf.get(c.venue_id)
    const start = v ? Math.max(c.start_hour, v.open_hour) : c.start_hour
    const end = v ? Math.min(c.end_hour, v.close_hour) : c.end_hour
    if (end <= start) continue
    put(c.venue_id, { key: `c${c.id}`, start, span: end - start, tone: 'closed', title: c.reason || '暫停開放' })
  }
  for (const b of data.value?.bookings ?? []) {
    const left = Math.max(0, Math.ceil((Date.parse(b.expires_at) - now.value) / 60e3))
    const title = b.status === 'pending' ? `剩 ${left} 分` : b.status === 'payment_confirming' ? '付款確認中' : b.status === 'cancelling' ? '退款中' : b.customer
    put(b.venue_id, { key: `b${b.id}`, start: b.start_hour, span: b.hours, tone: b.status === 'paid' ? 'paid' : b.status === 'cancelling' ? 'cancel' : 'hold', title })
  }
  return map
})

const LEGEND: [string, string][] = [['已付款', '#B7E6CC'], ['待付款', '#FFE4A8'], ['取消中', '#FFD7BE'], ['暫停開放', '#D3D9E2']]
</script>

<template>
  <div>
    <PageHead title="預約總覽" :description="`${formatSlotDate(date)} 所有場地的預約。`">
      <div class="flex flex-wrap items-end gap-2.5">
        <ActionButton kind="ghost" class="h-11 w-11" aria-label="前一天" @click="go(shift(-1))">‹</ActionButton>
        <input class="tool-input" type="date" aria-label="日期" :value="date" @change="go(($event.target as HTMLInputElement).value || todayTaipei())">
        <ActionButton kind="ghost" class="h-11 w-11" aria-label="後一天" @click="go(shift(1))">›</ActionButton>
        <ActionButton kind="ghost" class="h-11 w-[72px]" @click="go(todayTaipei())">今天</ActionButton>
      </div>
    </PageHead>

    <div v-if="data" class="grid gap-5">
      <div class="grid gap-[18px] md:grid-cols-3">
        <AdminKpi label="已付款" :value="`${data.kpi.paid_count} 場`" />
        <AdminKpi label="等待付款" :value="`${data.kpi.pending_count} 筆`" />
        <AdminKpi label="使用率" :value="`${data.kpi.usage_pct}%`" />
      </div>

      <AppPanel title="時間軸" body="white" class="[&>div]:p-0">
        <template #actions>
          <div class="flex flex-wrap gap-4 text-[13.5px] text-muted-foreground">
            <span v-for="[label, color] in LEGEND" :key="label"><i class="mr-1.5 inline-block size-3.5 rounded-[4px] align-[-2px]" :style="{ background: color }" />{{ label }}</span>
          </div>
        </template>

        <p v-if="!data.venues.length" class="p-[22px] text-muted-foreground">還沒有啟用的場地。</p>
        <div v-else class="overflow-x-auto">
          <div class="grid min-w-[900px]" :style="{ gridTemplateColumns: `140px repeat(${hours.length}, minmax(60px, 1fr))` }" role="table" aria-label="預約時間軸">
            <div class="h-10 border-b border-border bg-soft" />
            <div v-for="h in hours" :key="h" class="grid h-10 place-items-center border-b border-border bg-soft text-[15px] font-bold text-muted-foreground">{{ formatHour(h).slice(0, 2) }}</div>

            <template v-for="v in data.venues" :key="v.id">
              <div class="sticky left-0 z-[2] flex h-14 items-center border-b border-border bg-card px-3.5 font-bold">{{ v.name }}</div>
              <div
                v-for="h in hours"
                :key="h"
                :class="['relative h-14 border-r border-b border-[#E8EEF5] border-b-border', (h < v.open_hour || h >= v.close_hour) && 'bg-soft']"
              >
                <!-- 色塊放在開始的那一格，寬度跨過後面幾格（每格之間有 1px 的線） -->
                <span
                  v-if="blocks.get(v.id)?.get(h)"
                  :class="['absolute top-[7px] bottom-[7px] left-[3px] z-[1] overflow-hidden rounded-[9px] border-[1.5px] px-2 py-1 text-[12.5px] font-bold leading-[1.3]', TONES[blocks.get(v.id)!.get(h)!.tone]]"
                  :style="{ width: `calc(${blocks.get(v.id)!.get(h)!.span * 100}% + ${blocks.get(v.id)!.get(h)!.span - 1}px - 6px)` }"
                >
                  {{ blocks.get(v.id)!.get(h)!.title }}
                  <small class="block font-medium opacity-85">{{ formatHour(h) }}–{{ formatHour(h + blocks.get(v.id)!.get(h)!.span) }}</small>
                </span>
              </div>
            </template>
          </div>
        </div>
      </AppPanel>

      <p class="text-sm text-muted-foreground">灰底的格子是那個場地不開放的時間。顧客姓名只顯示一部分。</p>
    </div>
  </div>
</template>
