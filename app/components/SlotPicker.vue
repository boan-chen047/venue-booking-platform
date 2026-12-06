<script setup lang="ts">
// 時段格（04 第六章（三））：場地詳細頁（compact，一排 4 格）和選時段頁（一排盡量多）共用。
// 後端只給狀態代碼；「已過」「已過截止」由這裡依現在時間判斷（後端不知道使用者看畫面的時間）。
// 「現在」由頁面傳進來（useClock，每 30 秒更新），頁面自己判斷能不能選也用同一個時間，兩邊不會對不上。
import type { DaySlots } from '#shared/types/venue'
import type { HourRange } from '#shared/utils/slotRange'
import { formatHour, hasStarted, isBookable } from '#shared/utils/slot'

const props = withDefaults(defineProps<{
  day: DaySlots
  now: Date
  selected?: HourRange | null
  compact?: boolean
  hideStarted?: boolean // 場地詳細頁只列還沒開始的時段
  disabled?: boolean // 換日期還在讀新的時段、或正在送出：整排先不能按，免得點到上一天的時段
}>(), { selected: null, compact: false, hideStarted: false, disabled: false })
const emit = defineEmits<{ pick: [hour: number] }>()

type Cell = { hour: number, label: string, kind: 'free' | 'hold' | 'off', price: number }
// outside 不會出現在這裡（時段 API 只列場地開放時間內的整點），列出來是讓型別完整
const LABEL = { held: '保留中', mine: '你的保留', booked: '已預約', closed: '暫停開放', outside: '非開放時段' } as const

const cells = computed<Cell[]>(() => {
  const now = props.now
  return props.day.slots
    .filter(s => !(props.hideStarted && hasStarted(props.day.date, s.hour, now)))
    .map((s) => {
      if (hasStarted(props.day.date, s.hour, now)) return { hour: s.hour, label: '已過', kind: 'off', price: s.price }
      if (s.status !== 'free') return { hour: s.hour, label: LABEL[s.status], kind: s.status === 'held' || s.status === 'mine' ? 'hold' : 'off', price: s.price }
      if (!isBookable(props.day.date, s.hour, now)) return { hour: s.hour, label: '已過截止', kind: 'off', price: s.price }
      return { hour: s.hour, label: `$${s.price}`, kind: 'free', price: s.price }
    })
})

const isOn = (h: number) => !!props.selected && h >= props.selected.start && h <= props.selected.end
</script>

<template>
  <!-- inert：不能按、也不能用 Tab 停在上面。aria-busy 放在外面一層：inert 裡面的東西螢幕報讀軟體讀不到 -->
  <div v-if="cells.length" :aria-busy="disabled || undefined">
  <div
    class="grid gap-2 transition-opacity"
    :class="[compact ? 'grid-cols-4' : 'grid-cols-3 sm:grid-cols-[repeat(auto-fill,minmax(104px,1fr))] sm:gap-2.5', disabled && 'opacity-50']"
    :inert="disabled || undefined"
  >
    <button
      v-for="c in cells"
      :key="c.hour"
      type="button"
      class="slot"
      :class="[compact ? 'h-14' : 'h-16', c.kind === 'hold' && 'hold']"
      :disabled="c.kind !== 'free'"
      :aria-pressed="c.kind === 'free' ? isOn(c.hour) : undefined"
      :aria-label="`${formatHour(c.hour)} ${isOn(c.hour) ? '已選' : c.label}`"
      @click="emit('pick', c.hour)"
    >
      <b :class="compact ? 'text-[14px]' : 'text-[15px]'">{{ formatHour(c.hour) }}</b>
      <small :class="compact ? 'text-[11px]' : 'text-[12px]'">{{ isOn(c.hour) && !compact ? `已選取・${c.label}` : c.label }}</small>
    </button>
  </div>
  </div>
  <p v-else class="text-muted-foreground">這天的時段都已經開始了。</p>
</template>

<style scoped>
/* 樣式照 Stitch 設計稿 12/06：空閒白底、價格綠字；選中主色底加螢光綠外圈；保留中琥珀色；不能選的灰底 */
.slot {
  display: grid; place-items: center; align-content: center; gap: 2px; line-height: 1.2; border-radius: var(--radius-md); cursor: pointer;
  border: 1px solid var(--color-border); background: var(--color-card); color: var(--color-foreground);
  transition: background-color .12s ease-out, border-color .12s ease-out, transform .1s;
}
.slot b { font-family: var(--font-mono); font-weight: 600; font-variant-numeric: tabular-nums; }
.slot small { color: var(--color-success); font-weight: 600; font-variant-numeric: tabular-nums; }
.slot:hover:not([disabled]) { border-color: var(--color-primary); }
.slot:active:not([disabled]) { transform: translateY(1px); }
.slot:focus-visible { outline: 3px solid var(--color-ring); outline-offset: 2px; }
.slot[aria-pressed="true"] {
  background: var(--color-primary); border-color: var(--color-primary); color: #fff;
  box-shadow: 0 0 0 2px var(--color-volt), 0 1px 2px rgb(11 22 51 / .12);
}
.slot[aria-pressed="true"] small { color: var(--color-volt); }
.slot[disabled] { cursor: not-allowed; background: var(--color-surface-high); border-color: var(--color-surface-high); color: var(--color-muted-foreground); }
.slot[disabled] small { color: var(--color-muted-foreground); }
.slot.hold[disabled] { background: var(--color-amber); border-color: var(--color-amber); color: var(--color-amber-foreground); }
.slot.hold[disabled] small { color: var(--color-amber-foreground); }
</style>
