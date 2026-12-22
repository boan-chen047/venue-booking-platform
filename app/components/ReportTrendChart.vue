<script setup lang="ts">
// 報表的營收趨勢（12/22）：每一格（月、日或小時）並排兩根柱子，收款（chart-1）和已退款（chart-2）。
// 只有一個金額軸（兩個都是錢）；滑鼠移到哪一格就顯示那一格的收款、已退款、淨額。
// table 開著就改成表格（顏色分不出來、要抄數字的時候用；圖上沒有的數字表格都有）。
import { useElementSize } from '@vueuse/core'
import type { AdminReport } from '#shared/types/admin'

const props = defineProps<{ items: AdminReport['trend'], table?: boolean }>()

const box = ref<HTMLElement>()
const { width } = useElementSize(box)
const H = 260
const M = { top: 16, right: 8, bottom: 30, left: 64 }

/** 漂亮的刻度間距：1、2、5 × 10 的次方 */
function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(raw))
  const f = raw / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p
}
const max = computed(() => Math.max(0, ...props.items.flatMap(i => [i.received, i.refunded])))
const step = computed(() => niceStep(Math.max(max.value, 100) / 4))
const top = computed(() => Math.ceil(Math.max(max.value, 1) / step.value) * step.value)
const ticks = computed(() => Array.from({ length: Math.round(top.value / step.value) + 1 }, (_, i) => i * step.value))
/** 軸上的金額：一萬以上寫「1.2 萬」 */
const tickText = (n: number) => (top.value >= 10000 ? `${+(n / 10000).toFixed(1)} 萬` : n.toLocaleString('en-US'))

const plotW = computed(() => Math.max(width.value - M.left - M.right, 0))
const plotH = H - M.top - M.bottom
const band = computed(() => (props.items.length ? plotW.value / props.items.length : 0))
// 柱子最粗 24px，兩根中間留 2px，格子剩下的是空白
const barW = computed(() => Math.max(Math.min(24, (band.value - 6) / 2), 2))
const y = (v: number) => M.top + plotH - (v / top.value) * plotH
const x0 = (i: number) => M.left + i * band.value + band.value / 2 - barW.value - 1

/** 上面 4px 圓角、底部方的柱子 */
function bar(x: number, v: number): string {
  const h = (v / top.value) * plotH
  if (h <= 0) return ''
  const r = Math.min(4, h, barW.value / 2)
  const yt = M.top + plotH - h
  const w = barW.value
  return `M${x},${M.top + plotH}V${yt + r}Q${x},${yt} ${x + r},${yt}H${x + w - r}Q${x + w},${yt} ${x + w},${yt + r}V${M.top + plotH}Z`
}

/** 下面的標籤不要擠：12 個月全寫、24 小時每 3 小時、一個月寫 1、5、10…日 */
function showLabel(i: number): boolean {
  const n = props.items.length
  if (n <= 12) return true
  if (n === 24) return i % 3 === 0
  return i === 0 || (i + 1) % 5 === 0
}

const active = ref<number | null>(null)
const tip = computed(() => (active.value === null ? null : props.items[active.value]))
const tipLeft = computed(() => {
  if (active.value === null) return 0
  const center = M.left + active.value * band.value + band.value / 2
  return Math.min(Math.max(center - 90, 0), Math.max(width.value - 180, 0))
})
const empty = computed(() => max.value === 0)
</script>

<template>
  <div>
    <table v-if="table" class="data-table w-full">
      <thead><tr><th>時間</th><th class="text-right">收款</th><th class="text-right">已退款</th><th class="text-right">淨額</th></tr></thead>
      <tbody>
        <tr v-for="i in items" :key="i.key">
          <td>{{ i.label }}</td>
          <td class="text-right tabular-nums">{{ money(i.received) }}</td>
          <td class="text-right tabular-nums">{{ money(i.refunded) }}</td>
          <td class="text-right tabular-nums">{{ money(i.received - i.refunded) }}</td>
        </tr>
      </tbody>
    </table>
    <template v-else>
      <ul class="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-[14px]" aria-label="圖例">
        <li class="flex items-center gap-2"><span class="size-3 rounded-[3px] bg-chart-1" aria-hidden="true" />收款</li>
        <li class="flex items-center gap-2"><span class="size-3 rounded-[3px] bg-chart-2" aria-hidden="true" />已退款</li>
      </ul>
      <div ref="box" class="relative" @pointerleave="active = null">
        <p v-if="empty" class="grid h-[120px] place-items-center text-muted-foreground">這段期間沒有收款或退款。</p>
        <svg v-else-if="width" :width="width" :height="H" role="img" :aria-label="`營收趨勢，共 ${items.length} 格；看表格可以看每一格的數字`">
          <!-- 格線、金額軸 -->
          <g class="text-[12px] tabular-nums" fill="var(--color-muted-foreground)">
            <template v-for="t in ticks" :key="t">
              <line :x1="M.left" :x2="width - M.right" :y1="y(t)" :y2="y(t)" stroke="var(--color-chart-grid)" stroke-width="1" />
              <text :x="M.left - 8" :y="y(t) + 4" text-anchor="end">{{ tickText(t) }}</text>
            </template>
          </g>
          <!-- 滑鼠所在的那一格：淡淡的底 -->
          <rect v-if="active !== null" :x="M.left + active * band" :y="M.top" :width="band" :height="plotH" fill="var(--color-field)" />
          <g v-for="(it, i) in items" :key="it.key">
            <path :d="bar(x0(i), it.received)" fill="var(--color-chart-1)" />
            <path :d="bar(x0(i) + barW + 2, it.refunded)" fill="var(--color-chart-2)" />
            <text v-if="showLabel(i)" :x="M.left + i * band + band / 2" :y="H - 8" text-anchor="middle" class="text-[12px]" fill="var(--color-muted-foreground)">{{ it.label }}</text>
            <!-- 整格都是感應區，比柱子大 -->
            <rect :x="M.left + i * band" :y="M.top" :width="band" :height="plotH" fill="transparent" @pointerenter="active = i" />
          </g>
        </svg>
        <div
          v-if="tip"
          class="pointer-events-none absolute top-0 z-10 w-[180px] rounded-md border border-border bg-card px-3 py-2 text-[13px] shadow-panel"
          :style="{ left: `${tipLeft}px` }"
          role="status"
        >
          <p class="mb-1 font-semibold text-muted-foreground">{{ tip.label }}</p>
          <p class="flex items-center gap-2"><span class="h-0.5 w-3 bg-chart-1" aria-hidden="true" /><b class="tabular-nums">{{ money(tip.received) }}</b><span class="text-muted-foreground">收款</span></p>
          <p class="flex items-center gap-2"><span class="h-0.5 w-3 bg-chart-2" aria-hidden="true" /><b class="tabular-nums">{{ money(tip.refunded) }}</b><span class="text-muted-foreground">已退款</span></p>
          <p class="mt-1 border-t border-border pt-1"><b class="tabular-nums">{{ money(tip.received - tip.refunded) }}</b> <span class="text-muted-foreground">淨額</span></p>
        </div>
      </div>
    </template>
  </div>
</template>
