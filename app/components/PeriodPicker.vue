<script setup lang="ts">
// 後台「年、月、日分開查」的三個下拉（第 10 週《情境與畫面確認》畫面六，12/10 需求方確認；付款記錄、退款記錄共用）。
//   年一定要選；月、日可以留空：只選年看整年、選到月看整個月、三個都選看那一天。
//   沒選月，日是灰的（大的沒填，小的不能填）。
// 換了哪一格就 emit 新的 { y, m, d }，由頁面放進網址。
import type { Period } from '#shared/utils/period'
import { daysInMonth } from '#shared/utils/period'
import { todayTaipei } from '#shared/utils/slot'

const props = defineProps<{ period: Period | undefined, disabled?: boolean }>()
const emit = defineEmits<{ change: [value: { y: string, m: string, d: string }] }>()

// 年份從開站那年（2026）到今年
const years = computed(() => {
  const now = Number(todayTaipei().slice(0, 4))
  return Array.from({ length: Math.max(now - 2026 + 1, 1) }, (_, i) => String(now - i))
})
const days = computed(() => (props.period?.month ? daysInMonth(props.period.year, props.period.month) : 0))

function change(part: 'y' | 'm' | 'd', value: string) {
  const p = props.period
  const next = { y: p?.year ?? '', m: p?.month ?? '', d: p?.day ?? '' }
  next[part] = value
  // 換了年或月，原本的日可能不存在（2/30），而且換大的通常是要看整段，日清掉
  if (part !== 'd') next.d = ''
  // 沒選月，日不能填
  if (!next.m) next.d = ''
  emit('change', next)
}
</script>

<template>
  <div class="flex flex-wrap items-end gap-2.5">
    <select class="tool-input w-[104px]" aria-label="年" :value="period?.year" :disabled="disabled" @change="change('y', ($event.target as HTMLSelectElement).value)">
      <option v-for="y in years" :key="y" :value="y">{{ y }} 年</option>
    </select>
    <select class="tool-input w-[96px]" aria-label="月" :value="period?.month ?? ''" :disabled="disabled" @change="change('m', ($event.target as HTMLSelectElement).value)">
      <option value="">整年</option>
      <option v-for="m in 12" :key="m" :value="String(m).padStart(2, '0')">{{ m }} 月</option>
    </select>
    <select class="tool-input w-[96px]" aria-label="日" :value="period?.day ?? ''" :disabled="disabled || !period?.month" @change="change('d', ($event.target as HTMLSelectElement).value)">
      <option value="">整月</option>
      <option v-for="d in days" :key="d" :value="String(d).padStart(2, '0')">{{ d }} 日</option>
    </select>
  </div>
</template>
