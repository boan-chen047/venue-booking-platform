<script setup lang="ts">
// 時段格（04 第六章（三））：場地詳細頁（compact，一排 4 格）和選時段頁（一排盡量多）共用。
// 後端只給狀態代碼；「已過」「已過截止」由這裡依現在時間判斷（後端不知道使用者看畫面的時間）。
import type { DaySlots } from '#shared/types/venue'
import type { HourRange } from '#shared/utils/slotRange'
import { formatHour, hasStarted, isBookable } from '#shared/utils/slot'

const props = withDefaults(defineProps<{
  day: DaySlots
  selected?: HourRange | null
  compact?: boolean
  hideStarted?: boolean // 場地詳細頁只列還沒開始的時段
}>(), { selected: null, compact: false, hideStarted: false })
const emit = defineEmits<{ pick: [hour: number] }>()

type Cell = { hour: number, label: string, kind: 'free' | 'hold' | 'off', price: number }
// outside 不會出現在這裡（時段 API 只列場地開放時間內的整點），列出來是讓型別完整
const LABEL = { held: '保留中', mine: '你的保留', booked: '已預約', closed: '暫停開放', outside: '非開放時段' } as const

const cells = computed<Cell[]>(() => {
  const now = new Date()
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
  <div v-if="cells.length" class="grid gap-2" :class="compact ? 'grid-cols-4' : 'grid-cols-3 sm:grid-cols-[repeat(auto-fill,minmax(104px,1fr))] sm:gap-2.5'">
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
      <b :class="compact ? 'text-xl' : 'text-[22px]'">{{ formatHour(c.hour) }}</b>
      <small :class="compact ? 'text-[11.5px]' : 'text-xs'">{{ c.label }}</small>
    </button>
  </div>
  <p v-else class="text-muted-foreground">這天的時段都已經開始了。</p>
</template>

<style scoped>
.slot {
  display: grid; place-items: center; line-height: 1.2; border-radius: 12px; cursor: pointer; font-weight: 700;
  border: 1.5px solid var(--color-border); background: var(--color-card);
  transition: background-color .2s, border-color .2s, transform .1s;
}
.slot b { font-family: var(--font-num); font-style: italic; }
.slot small { color: var(--color-muted-foreground); font-weight: 500; }
.slot:hover:not([disabled]) { border-color: var(--color-brand); }
.slot:active:not([disabled]) { transform: translateY(1px); }
.slot:focus-visible { outline: 3px solid var(--color-ring); outline-offset: 2px; }
.slot[aria-pressed="true"] { background: var(--color-mine-bg); border-color: var(--color-mine-bd); color: var(--color-mine-fg); }
.slot[aria-pressed="true"] small { color: var(--color-mine-fg); }
.slot[disabled] { cursor: not-allowed; background: var(--color-muted); border-color: var(--color-muted); color: #8A96A8; }
.slot[disabled] small { color: #8A96A8; }
.slot.hold[disabled] { background: #FFF3D6; border-color: #F5D58A; color: #8A5600; }
.slot.hold[disabled] small { color: #8A5600; }
</style>
