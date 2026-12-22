<script setup lang="ts">
// 後台・報表（設計稿 docs/設計稿/後台_報表.html、功能清單 D2）。
// 四個數字：收款、已退款（只算轉帳成功）、退款處理中、淨收入（12/16 照 D2 情境；淨收入只扣真的退出去的錢）。
// 12/22 使用者要求「老闆想看的圖表」，加：
//   每個數字跟上一期比（前一天、前一個月、前一年）、營收趨勢、熱門時段、各場地營收與使用率、預約成交與流失、新會員與回頭客。
//   期間改用後台共用的查詢列（年／月／日）：選一天、一個月或一整年；以前的 ?period=day&date=、?month= 會換成新的網址。
//   開著的時候每 30 秒自動重新讀一次（切到別的分頁就不讀，回來馬上讀一次）；讀的時候畫面保留；換期間時稍微變淡，自動更新不變淡。
// 每張圖都可以「看表格」：顏色分不出來、要抄數字的時候用。
import type { AdminReport } from '#shared/types/admin'
import type { Period } from '#shared/utils/period'
import { periodText } from '#shared/utils/period'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '報表｜後台' })

const route = useRoute()
// 舊網址 → 年月日（以前的連結、書籤）
if (route.query.period === 'day' && typeof route.query.date === 'string') {
  const [y, m, d] = route.query.date.split('-')
  await navigateTo({ query: { y, m, d } }, { replace: true })
}
else if (typeof route.query.month === 'string' && route.query.y === undefined) {
  const [y, m] = route.query.month.split('-')
  await navigateTo({ query: { y, m } }, { replace: true })
}

const query = computed(() => ({ y: route.query.y, m: route.query.m, d: route.query.d }))
const { data: latest, refresh, status, error } = await useFetch<AdminReport>('/api/admin/reports', { query })
// 換期間、自動更新失敗時 useFetch 會先把資料清空：留著上一份，畫面才不會閃一下或整頁不見
const data = shallowRef(latest.value)
watch(latest, (v) => { if (v) data.value = v })
/** 換了期間、新的數字還沒回來 */
const switching = ref(false)
watch(query, () => { switching.value = true })
watch(status, (s) => { if (s !== 'pending') switching.value = false })

// ── 每 30 秒自動更新 ──
const REFRESH_MS = 30e3
let timer: ReturnType<typeof setInterval> | undefined
const visible = () => document.visibilityState === 'visible'
function onVisibility() {
  if (visible()) refresh()
}
onMounted(() => {
  timer = setInterval(() => { if (visible()) refresh() }, REFRESH_MS)
  document.addEventListener('visibilitychange', onVisibility)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  document.removeEventListener('visibilitychange', onVisibility)
})
const updatedText = computed(() => (data.value
  ? new Date(Date.parse(data.value.updated_at) + 8 * 3600e3).toISOString().slice(11, 19)
  : ''))

// ── 期間 ──
const period = computed<Period | undefined>(() => {
  const r = data.value
  if (!r) return undefined
  const [year, month, day] = r.value.split('-') as [string, string?, string?]
  return { year, month: month ?? null, day: day ?? null }
})
const rangeText = computed(() => periodText(period.value ?? null))
const PREV = { day: '前一天', month: '前一個月', year: '前一年' } as const
const prevLabel = computed(() => (data.value ? PREV[data.value.period] : ''))

/** 跟上一期比：漲跌幾 %；上一期是 0 算不出 %，寫差多少錢 */
function change(cur: number, prev: number): { text: string, dir: 'up' | 'down' | 'flat' } {
  if (cur === prev) return { text: '持平', dir: 'flat' }
  if (prev === 0) return { text: `${cur > 0 ? '+' : '-'}${money(Math.abs(cur))}`, dir: cur > 0 ? 'up' : 'down' }
  const pct = Math.round(((cur - prev) / Math.abs(prev)) * 100)
  return { text: `${pct > 0 ? '+' : ''}${pct}%`, dir: cur > prev ? 'up' : 'down' }
}
/** 收款、淨收入漲是好事；已退款漲是壞事；退款處理中不比 */
const kpis = computed(() => {
  const r = data.value
  if (!r) return []
  return [
    { label: '收款', value: r.received, prev: r.previous.received as number | null, upIsGood: true, alert: false },
    { label: '已退款', value: r.refunded, prev: r.previous.refunded as number | null, upIsGood: false, alert: r.refunded > 0 },
    { label: '退款處理中', value: r.refunding, prev: null, upIsGood: true, alert: false },
    { label: '淨收入', value: r.net, prev: r.previous.net as number | null, upIsGood: true, alert: false },
  ]
})
function tone(dir: 'up' | 'down' | 'flat', upIsGood: boolean): string {
  if (dir === 'flat') return 'text-muted-foreground'
  return (dir === 'up') === upIsGood ? 'text-success' : 'text-destructive'
}

// ── 各場地：收款由高到低 ──
const venues = computed(() => [...(data.value?.venues ?? [])].sort((a, b) => b.revenue - a.revenue))
/** 停用的場地不列在下面，但收過的錢還是算在總收款裡 */
const otherRevenue = computed(() => (data.value ? data.value.received - venues.value.reduce((s, v) => s + v.revenue, 0) : 0))
const maxRevenue = computed(() => Math.max(1, ...venues.value.map(v => v.revenue)))

// ── 顧客 ──
const returningPct = computed(() => {
  const c = data.value?.customers
  return c?.paying ? Math.round((c.returning / c.paying) * 100) : 0
})

// ── 每張圖的「看表格」 ──
const tables = reactive({ trend: false, heat: false, funnel: false })
</script>

<template>
  <div>
    <PageHead title="營收與使用率" :description="`${rangeText}的收款、退款、使用率和預約狀況。`">
      <QueryBar :period="{ value: period }" />
    </PageHead>
    <p class="-mt-2 mb-4 text-[13px] text-muted-foreground">
      每 30 秒自動更新<template v-if="updatedText">・最後更新 {{ updatedText }}</template><template v-if="status === 'pending'">・更新中…</template>
    </p>
    <NoticeBox v-if="error" tone="error" class="mb-4">報表讀取失敗{{ data ? '，下面是上一次讀到的資料' : '' }}。30 秒後會自動再試一次。</NoticeBox>

    <div v-if="data" class="grid gap-5 transition-opacity" :class="switching ? 'opacity-60' : ''">
      <div class="grid gap-[18px] sm:grid-cols-2 xl:grid-cols-4">
        <AdminKpi v-for="k in kpis" :key="k.label" :label="k.label" :value="money(k.value)" :alert="k.alert">
          <p v-if="k.prev !== null" class="mt-1 text-[13px]">
            <span :class="['font-semibold', tone(change(k.value, k.prev).dir, k.upIsGood)]">
              <template v-if="change(k.value, k.prev).dir === 'up'">▲ </template>
              <template v-else-if="change(k.value, k.prev).dir === 'down'">▼ </template>{{ change(k.value, k.prev).text }}
            </span>
            <span class="text-muted-foreground">・{{ prevLabel }} {{ money(k.prev) }}</span>
          </p>
          <p v-else class="mt-1 text-[13px] text-muted-foreground">還沒有結果的退款</p>
        </AdminKpi>
      </div>
      <p class="text-[13px] text-muted-foreground">已退款只算轉帳成功的；退款處理中的錢還沒離開帳戶，不從淨收入扣。收款照入帳時間、已退款照轉帳成功的時間分。</p>

      <AppPanel title="營收趨勢" body="white">
        <template #actions>
          <ActionButton kind="ghost" size="sm" :aria-pressed="tables.trend" @click="tables.trend = !tables.trend">{{ tables.trend ? '看圖表' : '看表格' }}</ActionButton>
        </template>
        <p class="mb-3 text-[13px] text-muted-foreground">{{ data.period === 'year' ? '每個月' : data.period === 'month' ? '每一天' : '每個小時' }}的收款和已退款</p>
        <ReportTrendChart :items="data.trend" :table="tables.trend" />
      </AppPanel>

      <div class="grid items-stretch gap-5 xl:grid-cols-2">
        <AppPanel title="熱門時段" body="white">
          <template #actions>
            <ActionButton kind="ghost" size="sm" :aria-pressed="tables.heat" @click="tables.heat = !tables.heat">{{ tables.heat ? '看圖表' : '看表格' }}</ActionButton>
          </template>
          <p class="mb-3 text-[13px] text-muted-foreground">已付款場次在每個星期幾、每個小時佔了幾小時（所有場地加起來），用來看尖峰、離峰</p>
          <ReportHeatmap :data="data.heatmap" :table="tables.heat" />
        </AppPanel>
        <AppPanel title="預約成交與流失" body="white">
          <template #actions>
            <ActionButton kind="ghost" size="sm" :aria-pressed="tables.funnel" @click="tables.funnel = !tables.funnel">{{ tables.funnel ? '看圖表' : '看表格' }}</ActionButton>
          </template>
          <ReportFunnel :funnel="data.funnel" :table="tables.funnel" />
        </AppPanel>
      </div>

      <AppPanel title="各場地營收與使用率" body="white">
        <template #actions><p class="text-[13px] text-muted-foreground">使用率＝已付款時數 ÷（開放時數 − 暫停開放時數）</p></template>
        <p v-if="!venues.length" class="text-muted-foreground">還沒有啟用的場地。</p>
        <template v-else>
          <div class="mb-2 hidden grid-cols-[minmax(0,140px)_1fr_1fr] gap-5 text-[13px] font-semibold text-muted-foreground md:grid">
            <span>場地（照收款排）</span><span>收款</span><span>使用率</span>
          </div>
          <ul class="grid gap-4">
            <li v-for="v in venues" :key="v.id" class="grid items-center gap-x-5 gap-y-1.5 md:grid-cols-[minmax(0,140px)_1fr_1fr]">
              <b class="truncate">{{ v.name }}</b>
              <div class="grid grid-cols-[1fr_88px] items-center gap-3">
                <div class="h-[14px]" role="img" :aria-label="`收款 ${money(v.revenue)}`">
                  <div v-if="v.revenue" class="h-full rounded-r-[4px] bg-chart-1" :style="{ width: `${(v.revenue / maxRevenue) * 100}%` }" />
                </div>
                <span class="text-right font-bold tabular-nums">{{ money(v.revenue) }}</span>
              </div>
              <div class="grid grid-cols-[1fr_64px] items-center gap-3">
                <div class="h-[14px] overflow-hidden rounded-full bg-surface-high" role="img" :aria-label="`${v.paid_hours} 小時，共 ${v.open_hours} 小時`">
                  <div class="h-full rounded-full bg-primary" :style="{ width: `${Math.min(v.usage_pct, 100)}%` }" />
                </div>
                <span class="text-right text-[18px] font-bold tabular-nums">{{ v.usage_pct }}%</span>
              </div>
            </li>
          </ul>
          <p v-if="otherRevenue > 0" class="mt-4 text-[13px] text-muted-foreground">另外有 {{ money(otherRevenue) }} 是已停用場地的收款，有算在上面的總收款裡。</p>
        </template>
      </AppPanel>

      <AppPanel title="顧客" body="white">
        <div class="grid gap-3 sm:grid-cols-3">
          <div class="rounded-md bg-field px-4 py-3">
            <p class="text-[13px] text-muted-foreground">新加入的會員</p>
            <p class="text-[26px] font-extrabold tabular-nums">{{ data.customers.new_members }} 位</p>
          </div>
          <div class="rounded-md bg-field px-4 py-3">
            <p class="text-[13px] text-muted-foreground">有付款的顧客</p>
            <p class="text-[26px] font-extrabold tabular-nums">{{ data.customers.paying }} 位</p>
          </div>
          <div class="rounded-md bg-field px-4 py-3">
            <p class="text-[13px] text-muted-foreground">回頭客（以前就付過款）</p>
            <p class="text-[26px] font-extrabold tabular-nums">{{ data.customers.returning }} 位<span class="ml-2 text-[15px] font-semibold text-muted-foreground">佔 {{ returningPct }}%</span></p>
          </div>
        </div>
      </AppPanel>

      <p class="text-[13px] text-muted-foreground">每月 1 日會自動把上個月的月報表存到 Google 雲端硬碟（排程紀錄看得到結果）。</p>
    </div>
  </div>
</template>
