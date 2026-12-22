<script setup lang="ts">
// 後台「年、月、日分開查」的三個下拉（第 10 週《情境與畫面確認》畫面六，12/10 需求方確認）。
//   年一定要選；月、日可以留空：只選年看整年、選到月看整個月、三個都選看那一天。
//   沒選月，日是灰的（大的沒填，小的不能填）。
// 12/22 做成後台共用（QueryBar 用）：
//   finest：這頁最細到哪一級，比它細的選單鎖起來（例如會員管理只到月，日的選單不能選）
//   allowAll：年的選單最前面有「全部」，選了月、日都鎖起來
// 換了哪一格就 emit 新的 { y, m, d }（全部是 y=all），由頁面放進網址。
import type { Period, PeriodFinest } from '#shared/utils/period'
import { daysInMonth } from '#shared/utils/period'
import { todayTaipei } from '#shared/utils/slot'

const props = withDefaults(defineProps<{
  period: Period | null | undefined
  disabled?: boolean
  finest?: PeriodFinest
  allowAll?: boolean
  /** 年的選單最晚到哪年；比今年早的不算（公告會排到明年，12/22） */
  lastYear?: number
}>(), { finest: 'day' })
const emit = defineEmits<{ change: [value: { y: string, m: string, d: string }] }>()

// 年份從開站那年（2026）到今年（或 lastYear）；最多往後 5 年，日期填錯很遠時選單不會變很長
const years = computed(() => {
  const now = Number(todayTaipei().slice(0, 4))
  const last = Math.min(Math.max(now, props.lastYear ?? 0), now + 5)
  return Array.from({ length: Math.max(last - 2026 + 1, 1) }, (_, i) => String(last - i))
})
const days = computed(() => (props.period?.month ? daysInMonth(props.period.year, props.period.month) : 0))
const monthLocked = computed(() => props.finest === 'year' || !props.period)
const dayLocked = computed(() => props.finest !== 'day' || !props.period?.month)
/** 鎖住時滑鼠移上去的提示：為什麼不能選 */
const monthHint = computed(() => (!monthLocked.value ? undefined : props.finest === 'year' ? '這一頁只看到年' : '先選年'))
const dayHint = computed(() => (!dayLocked.value ? undefined : props.finest !== 'day' ? '這一頁只看到月' : '先選月'))

function change(part: 'y' | 'm' | 'd', value: string) {
  const p = props.period
  const next = { y: p?.year ?? 'all', m: p?.month ?? '', d: p?.day ?? '' }
  next[part] = value
  // 換了年或月，原本的日可能不存在（2/30），而且換大的通常是要看整段，日清掉
  if (part !== 'd') next.d = ''
  // 選了全部，月、日都清掉；沒選月，日不能填
  if (next.y === 'all') next.m = ''
  if (!next.m) next.d = ''
  emit('change', next)
}
</script>

<template>
  <div class="flex flex-wrap items-end gap-2.5">
    <select class="tool-input w-[104px]" aria-label="年" :value="period?.year ?? 'all'" :disabled="disabled" @change="change('y', ($event.target as HTMLSelectElement).value)">
      <option v-if="allowAll" value="all">全部</option>
      <option v-for="y in years" :key="y" :value="y">{{ y }} 年</option>
    </select>
    <select class="tool-input w-[96px]" aria-label="月" :value="monthLocked ? '' : (period?.month ?? '')" :disabled="disabled || monthLocked" :title="monthHint" @change="change('m', ($event.target as HTMLSelectElement).value)">
      <option value="">整年</option>
      <option v-for="m in 12" :key="m" :value="String(m).padStart(2, '0')">{{ m }} 月</option>
    </select>
    <select class="tool-input w-[96px]" aria-label="日" :value="dayLocked ? '' : (period?.day ?? '')" :disabled="disabled || dayLocked" :title="dayHint" @change="change('d', ($event.target as HTMLSelectElement).value)">
      <option value="">整月</option>
      <option v-for="d in days" :key="d" :value="String(d).padStart(2, '0')">{{ d }} 日</option>
    </select>
  </div>
</template>
