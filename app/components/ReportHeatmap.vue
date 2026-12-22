<script setup lang="ts">
// 報表的熱門時段（12/22）：星期一到日 × 場地開放的每個小時，格子越深代表已付款場次佔越多小時。
// 只用一個顏色由淺到深（chart-1）；0 是底色。滑鼠移到格子上顯示是哪一格、幾小時，最熱門的那一格另外寫在上面。
// table 開著就改成表格。
import type { AdminReport } from '#shared/types/admin'

const props = defineProps<{ data: AdminReport['heatmap'], table?: boolean }>()

const DAYS = ['週一', '週二', '週三', '週四', '週五', '週六', '週日']
const hourText = (h: number) => `${String(h).padStart(2, '0')}:00`
const max = computed(() => Math.max(0, ...props.data.cells.flat()))
/** 0 是底色，其他照比例混主色（最少 15%，最淺的也看得出有人） */
function color(v: number): string {
  if (!v || !max.value) return 'var(--color-field)'
  const pct = Math.round(15 + (v / max.value) * 85)
  return `color-mix(in oklab, var(--color-chart-1) ${pct}%, var(--color-card))`
}
const peak = computed(() => {
  let best: { day: number, hour: number, v: number } | null = null
  props.data.cells.forEach((row, d) => row.forEach((v, i) => {
    if (v > 0 && (!best || v > best.v)) best = { day: d, hour: props.data.hours[i]!, v }
  }))
  return best as { day: number, hour: number, v: number } | null
})

const active = ref<{ day: number, i: number } | null>(null)
const activeText = computed(() => {
  if (!active.value) return ''
  const h = props.data.hours[active.value.i]!
  return `${DAYS[active.value.day]} ${hourText(h)}–${hourText(h + 1)}：${props.data.cells[active.value.day]![active.value.i]} 小時`
})
</script>

<template>
  <div>
    <p class="mb-3 text-[14px]">
      <template v-if="peak">最熱門：<b>{{ DAYS[peak.day] }} {{ hourText(peak.hour) }}–{{ hourText(peak.hour + 1) }}</b>（{{ peak.v }} 小時）</template>
      <template v-else><span class="text-muted-foreground">這段期間沒有已付款的場次。</span></template>
    </p>
    <div v-if="table" class="overflow-x-auto">
      <table class="data-table w-full">
        <thead><tr><th>星期</th><th v-for="h in data.hours" :key="h" class="text-right">{{ h }}</th></tr></thead>
        <tbody>
          <tr v-for="(row, d) in data.cells" :key="d">
            <td>{{ DAYS[d] }}</td>
            <td v-for="(v, i) in row" :key="i" class="text-right tabular-nums">{{ v }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-else-if="data.hours.length" class="overflow-x-auto" @pointerleave="active = null">
      <div
        class="grid min-w-[400px] gap-[2px] p-1 text-[12px]"
        :style="{ gridTemplateColumns: `40px repeat(${data.hours.length}, minmax(0, 1fr))` }"
        role="img"
        :aria-label="`熱門時段：星期一到日、${hourText(data.hours[0]!)} 到 ${hourText(data.hours.at(-1)! + 1)} 每個小時的已付款時數；看表格可以看每一格的數字`"
      >
        <span />
        <span v-for="h in data.hours" :key="h" class="pb-1 text-center text-muted-foreground tabular-nums">{{ h }}</span>
        <template v-for="(row, d) in data.cells" :key="d">
          <span class="self-center text-muted-foreground">{{ DAYS[d] }}</span>
          <span
            v-for="(v, i) in row"
            :key="i"
            class="h-8 rounded-[4px]"
            :class="active?.day === d && active.i === i ? 'outline-2 outline-offset-1 outline-foreground' : ''"
            :style="{ background: color(v) }"
            @pointerenter="active = { day: d, i }"
          />
        </template>
      </div>
      <div class="mt-3 flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted-foreground">
        <p class="min-h-5" role="status">{{ activeText }}</p>
        <p class="flex items-center gap-2">
          少
          <span class="h-2.5 w-28 rounded-full" style="background: linear-gradient(to right, var(--color-field), color-mix(in oklab, var(--color-chart-1) 15%, var(--color-card)), var(--color-chart-1))" aria-hidden="true" />
          多（最多 {{ max }} 小時）
        </p>
      </div>
    </div>
  </div>
</template>
