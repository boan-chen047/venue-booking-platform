<script setup lang="ts">
// 後台・預約總覽（功能清單 D2；12/06 起畫面照 Stitch 設計稿「管理者後台 — 預約總覽與時間軸」）。
// 一天裡所有啟用場地的時間軸：橫的是小時、直的是場地，色塊是預約或暫停開放。
// 看哪一天記在網址上（?date=2026-11-14），重新整理、傳網址給別人都是同一天。
// 12/16 照第 10 週《情境與畫面確認》畫面一（12/10 需求方確認）：時間軸上面加「場地」，時間軸、上面三個數字都跟著它；
// 下面加一張預約清單和「狀態」篩選，狀態只管清單、只看這一天（要追好幾天前沒退完的，看退款記錄的「要處理」）。
// 場地、狀態也記在網址上（venue_id、status）。
import type { AdminOverview } from '#shared/types/admin'
import { formatHour, formatSlotDate, todayTaipei } from '#shared/utils/slot'
import { ChevronLeft, ChevronRight, CircleCheck, Timer, Zap } from '@lucide/vue'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '預約總覽｜後台' })

const route = useRoute()
const date = computed(() => (typeof route.query.date === 'string' ? route.query.date : todayTaipei()))
const venueQuery = computed(() => route.query.venue_id)
const { data } = await useFetch<AdminOverview>('/api/admin/bookings', { query: { date, venue_id: venueQuery } })

/** 改一個條件：其他條件留著，空的不放進網址；今天不寫 date */
function setQuery(patch: Record<string, string>) {
  const next: Record<string, string> = {}
  for (const [k, v] of Object.entries({ ...route.query, ...patch })) if (typeof v === 'string' && v) next[k] = v
  if (next.date === todayTaipei()) delete next.date
  return navigateTo({ query: next })
}

const DAY_MS = 24 * 3600e3
const shift = (days: number) => new Date(Date.parse(`${date.value}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
const go = (d: string) => setQuery({ date: d })

/** 時間軸上要畫的場地：選了場地就只剩那一列 */
const shownVenues = computed(() => (data.value?.venues ?? []).filter(v => data.value?.venue_id == null || v.id === data.value.venue_id))
const venueName = computed(() => new Map((data.value?.venues ?? []).map(v => [v.id, v.name])))

/** 時間軸要畫哪幾個小時：畫出來的場地裡最早開、最晚關的範圍 */
const hours = computed(() => {
  const venues = shownVenues.value
  if (!venues.length) return []
  const from = Math.min(...venues.map(v => v.open_hour))
  const to = Math.max(...venues.map(v => v.close_hour))
  return Array.from({ length: to - from }, (_, i) => from + i)
})

type Tone = 'paid' | 'hold' | 'cancel' | 'closed'
interface Block { key: string, start: number, span: number, tone: Tone, title: string }

// 色塊顏色照 Stitch 設計稿 12/06：已付款綠、待付款琥珀、取消中磚紅、暫停開放灰
const TONES: Record<Tone, string> = {
  paid: 'bg-success text-success-foreground',
  hold: 'bg-amber text-amber-foreground',
  cancel: 'bg-book text-white',
  closed: 'bg-surface-high text-foreground',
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
    if (!b.holds_slots) continue
    const left = Math.max(0, Math.ceil((Date.parse(b.expires_at) - now.value) / 60e3))
    const title = b.status === 'pending' ? `剩 ${left} 分` : b.status === 'payment_confirming' ? '付款確認中' : b.status === 'cancelling' ? '退款中' : b.customer
    put(b.venue_id, { key: `b${b.id}`, start: b.start_hour, span: b.hours, tone: b.status === 'paid' ? 'paid' : b.status === 'cancelling' ? 'cancel' : 'hold', title })
  }
  return map
})

const LEGEND: [string, string][] = [['已付款', 'bg-success'], ['待付款', 'bg-amber'], ['取消中', 'bg-book'], ['暫停開放', 'bg-surface-high']]

// ─── 預約清單（畫面一下半部） ───
type Item = AdminOverview['bookings'][number]
const STATUS_OPTIONS: [Item['status'], string][] = [['paid', '已付款'], ['pending', '待付款'], ['payment_confirming', '付款確認中'], ['cancelling', '取消中']]
const statusFilter = computed(() => STATUS_OPTIONS.find(([k]) => k === route.query.status)?.[0] ?? null)
const items = computed(() => (data.value?.bookings ?? []).filter(b => !statusFilter.value || b.status === statusFilter.value))
const CHIP: Record<Item['status'], string> = {
  paid: 'bg-free-bg text-free-fg',
  pending: 'bg-hold-bg text-hold-fg',
  payment_confirming: 'bg-hold-bg text-hold-fg',
  cancelling: 'bg-error-container text-error-foreground',
}
function statusText(b: Item) {
  if (b.status === 'pending') return `待付款，剩 ${Math.max(0, Math.ceil((Date.parse(b.expires_at) - now.value) / 60e3))} 分鐘`
  return STATUS_OPTIONS.find(([k]) => k === b.status)![1]
}
</script>

<template>
  <div>
    <!-- 標題＋「N 面場地營運中」小標；換日期放在說明文字下面（12/07 使用者指定，原本在右邊；樣式照 Stitch 設計稿 12/06） -->
    <div class="pt-8 pb-6">
      <div class="flex flex-wrap items-center gap-2">
        <h1 class="font-brand text-[clamp(28px,4vw,40px)] leading-tight font-extrabold tracking-[-0.5px]">預約總覽</h1>
        <span v-if="data" class="rounded-full bg-volt px-2.5 py-1 text-[13px] font-semibold text-volt-foreground">{{ data.venues.length }} 面場地營運中</span>
      </div>
      <p class="mt-1.5 text-muted-foreground">{{ formatSlotDate(date) }} 所有場地的預約排程與營運指標。</p>
      <div class="mt-4 flex flex-wrap items-center gap-2">
        <ActionButton kind="ghost" class="h-11 w-11" aria-label="前一天" @click="go(shift(-1))"><ChevronLeft class="size-5" aria-hidden="true" /></ActionButton>
        <input class="tool-input" type="date" aria-label="日期" :value="date" @change="go(($event.target as HTMLInputElement).value || todayTaipei())">
        <ActionButton kind="ghost" class="h-11 w-11" aria-label="後一天" @click="go(shift(1))"><ChevronRight class="size-5" aria-hidden="true" /></ActionButton>
        <ActionButton kind="primary" class="h-11 w-[72px]" @click="go(todayTaipei())">今天</ActionButton>
      </div>
    </div>

    <div v-if="data" class="grid gap-8">
      <div class="grid items-stretch gap-6 md:grid-cols-3">
        <AdminKpi label="已付款場次" :value="`${data.kpi.paid_count} 場`" :icon="CircleCheck" />
        <AdminKpi label="等待付款中" :value="`${data.kpi.pending_count} 筆`" :icon="Timer" tone="book">
          <template #side><span class="text-[13px] font-semibold text-muted-foreground">逾 15 分鐘自動釋放</span></template>
        </AdminKpi>
        <AdminKpi label="場地使用率" :value="`${data.kpi.usage_pct}%`" :icon="Zap" tone="primary">
          <div class="mt-2 h-2.5 overflow-hidden rounded-full bg-surface-high" aria-hidden="true">
            <div class="h-full rounded-full bg-primary" :style="{ width: `${Math.min(100, data.kpi.usage_pct)}%` }" />
          </div>
        </AdminKpi>
      </div>

      <div class="-mb-4 flex flex-wrap items-center gap-2.5">
        <label for="overview-venue" class="font-semibold">場地</label>
        <select id="overview-venue" class="tool-input w-[200px]" aria-label="場地" :value="data.venue_id ?? ''" @change="setQuery({ venue_id: ($event.target as HTMLSelectElement).value })">
          <option value="">全部場地</option>
          <option v-for="v in data.venues" :key="v.id" :value="v.id">{{ v.name }}</option>
        </select>
      </div>

      <AppPanel title="場地 × 小時時間軸" body="white" class="[&>div]:p-0">
        <template #actions>
          <div class="flex flex-wrap gap-4 text-[13px] font-semibold text-muted-foreground">
            <span v-for="[label, color] in LEGEND" :key="label"><i class="mr-1.5 inline-block size-3 rounded-[3px] align-[-1px]" :class="color" />{{ label }}</span>
          </div>
        </template>

        <p v-if="!data.venues.length" class="p-[22px] text-muted-foreground">還沒有啟用的場地。</p>
        <div v-else class="overflow-x-auto">
          <div class="grid min-w-[900px]" :style="{ gridTemplateColumns: `140px repeat(${hours.length}, minmax(60px, 1fr))` }" role="table" aria-label="預約時間軸">
            <div class="flex h-10 items-center border-b border-border bg-card px-4 text-[13px] font-semibold text-muted-foreground">場地名稱</div>
            <div v-for="h in hours" :key="h" class="grid h-10 place-items-center border-b border-border bg-card font-mono font-semibold text-muted-foreground tabular-nums">{{ formatHour(h).slice(0, 2) }}</div>

            <template v-for="v in shownVenues" :key="v.id">
              <div class="sticky left-0 z-[2] flex h-16 items-center border-b border-border bg-card px-4 font-semibold">{{ v.name }}</div>
              <div
                v-for="h in hours"
                :key="h"
                :class="['relative h-16 border-r border-b border-r-[#E5EAF2] border-b-border', (h < v.open_hour || h >= v.close_hour) && 'bg-soft']"
              >
                <!-- 色塊放在開始的那一格，寬度跨過後面幾格（每格之間有 1px 的線） -->
                <span
                  v-if="blocks.get(v.id)?.get(h)"
                  :class="['absolute top-2 bottom-2 left-[3px] z-[1] overflow-hidden rounded-md px-2.5 py-1 text-[13px] font-semibold leading-[1.3]', TONES[blocks.get(v.id)!.get(h)!.tone]]"
                  :style="{ width: `calc(${blocks.get(v.id)!.get(h)!.span * 100}% + ${blocks.get(v.id)!.get(h)!.span - 1}px - 6px)` }"
                >
                  {{ blocks.get(v.id)!.get(h)!.title }}
                  <small class="block font-mono text-[12px] font-semibold opacity-90 tabular-nums">{{ formatHour(h) }}–{{ formatHour(h + blocks.get(v.id)!.get(h)!.span) }}</small>
                </span>
              </div>
            </template>
          </div>
        </div>
      </AppPanel>

      <div class="-mb-4 flex flex-wrap items-center gap-2.5">
        <label for="overview-status" class="font-semibold">狀態</label>
        <select id="overview-status" class="tool-input w-[160px]" aria-label="狀態" :value="statusFilter ?? ''" @change="setQuery({ status: ($event.target as HTMLSelectElement).value })">
          <option value="">全部</option>
          <option v-for="[value, label] in STATUS_OPTIONS" :key="value" :value="value">{{ label }}</option>
        </select>
      </div>

      <AppPanel title="預約清單" body="white" class="[&>div]:p-0">
        <p v-if="!items.length" class="p-[22px] text-muted-foreground">{{ formatSlotDate(date) }}沒有符合條件的預約。</p>
        <div v-else class="overflow-x-auto">
          <table class="data-table min-w-[640px]" aria-label="預約清單">
            <thead>
              <tr><th>時段</th><th>場地</th><th>顧客</th><th>狀態</th></tr>
            </thead>
            <tbody>
              <tr v-for="b in items" :key="b.id">
                <td class="whitespace-nowrap font-mono tabular-nums">{{ formatHour(b.start_hour) }}–{{ formatHour(b.start_hour + b.hours) }}</td>
                <td>{{ venueName.get(b.venue_id) }}</td>
                <td>{{ b.customer }}</td>
                <td><span :class="['inline-flex h-7 items-center justify-center rounded-full px-3 text-[12px] font-bold whitespace-nowrap', CHIP[b.status]]">{{ statusText(b) }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </AppPanel>

      <p class="text-[13px] text-muted-foreground">灰底的格子是那個場地不開放的時間。顧客姓名只顯示一部分。狀態篩選只看這一天；要追好幾天前沒退完的退款，看退款記錄的「要處理」。</p>
    </div>
  </div>
</template>
