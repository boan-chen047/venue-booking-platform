<script setup lang="ts">
// 報表的預約成交與流失（12/22）：這段期間送出的預約，後來各是什麼結果，畫成一條分段的長條（整條＝送出的預約）。
// 四段照固定順序和顏色（chart-1～4），比例寫在色塊裡、放不下就只在圖例和表格；下面另外寫成交率、流失率。
import type { AdminReport } from '#shared/types/admin'

const props = defineProps<{ funnel: AdminReport['funnel'], table?: boolean }>()

const parts = computed(() => {
  const f = props.funnel
  return [
    { key: 'kept', label: '付款成功、沒有取消', value: f.paid - f.cancelled_after_paid, color: 'var(--color-chart-1)', ink: '#FFFFFF' },
    { key: 'cancelled', label: '付款後取消退款', value: f.cancelled_after_paid, color: 'var(--color-chart-2)', ink: 'var(--color-foreground)' },
    { key: 'unpaid', label: '沒付款（逾時、取消）', value: f.unpaid, color: 'var(--color-chart-3)', ink: 'var(--color-foreground)' },
    { key: 'waiting', label: '還在等付款', value: f.waiting, color: 'var(--color-chart-4)', ink: 'var(--color-foreground)' },
  ]
})
const pct = (n: number) => (props.funnel.submitted ? Math.round((n / props.funnel.submitted) * 100) : 0)
const summary = computed(() => parts.value.map(p => `${p.label} ${p.value} 筆（${pct(p.value)}%）`).join('、'))
</script>

<template>
  <div>
    <p v-if="!funnel.submitted" class="text-muted-foreground">這段期間沒有人送出預約。</p>
    <template v-else>
      <p class="mb-3 text-[14px]">這段期間送出 <b class="tabular-nums">{{ funnel.submitted }}</b> 筆預約，後來：</p>
      <table v-if="table" class="data-table w-full">
        <thead><tr><th>結果</th><th class="text-right">筆數</th><th class="text-right">比例</th></tr></thead>
        <tbody>
          <tr v-for="p in parts" :key="p.key"><td>{{ p.label }}</td><td class="text-right tabular-nums">{{ p.value }}</td><td class="text-right tabular-nums">{{ pct(p.value) }}%</td></tr>
        </tbody>
      </table>
      <template v-else>
        <div class="flex h-7 w-full gap-[2px]" role="img" :aria-label="`送出 ${funnel.submitted} 筆預約：${summary}`">
          <template v-for="p in parts" :key="p.key">
            <div
              v-if="p.value"
              class="flex min-w-[4px] items-center overflow-hidden rounded-[4px] px-2 text-[13px] font-semibold whitespace-nowrap"
              :style="{ flexGrow: p.value, flexBasis: 0, background: p.color, color: p.ink }"
              :title="`${p.label}：${p.value} 筆（${pct(p.value)}%）`"
            >
              <span v-if="pct(p.value) >= 12">{{ pct(p.value) }}%</span>
            </div>
          </template>
        </div>
        <ul class="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[14px]" aria-label="圖例">
          <li v-for="p in parts" :key="p.key" class="flex items-center gap-2">
            <span class="size-3 rounded-[3px]" :style="{ background: p.color }" aria-hidden="true" />{{ p.label }}
            <span class="text-muted-foreground tabular-nums">{{ p.value }} 筆</span>
          </li>
        </ul>
      </template>
      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <div class="rounded-md bg-field px-4 py-3">
          <p class="text-[13px] text-muted-foreground">成交率（有付款的，含後來取消的）</p>
          <p class="font-num text-[26px] font-extrabold">{{ pct(funnel.paid) }}%</p>
        </div>
        <div class="rounded-md bg-field px-4 py-3">
          <p class="text-[13px] text-muted-foreground">流失率（沒付款）</p>
          <p class="font-num text-[26px] font-extrabold">{{ pct(funnel.unpaid) }}%</p>
        </div>
      </div>
    </template>
  </div>
</template>
