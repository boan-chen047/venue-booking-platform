<script setup lang="ts">
// 篩選欄位（04 第六章（一））：欄位只寫一次，電腦版直接排一排（layout="row"），
// 手機、平板放進從下方滑出的面板（layout="sheet"）。改了欄位不會馬上查詢，由頁面決定什麼時候套用。
import { DEFAULT_RANGE, bookableHours, formatHour, formatSlotDate, maxHours, type OpenRange } from '#shared/utils/slot'

export interface Filters {
  date: string
  hour: number
  hours: number
  type: string // ''＝全部
  capacity: number // 0＝不限
  availableOnly: boolean
}

// ranges：所有啟用場地的開放時間（後端 GET /api/venues 回的），開始時間選單只列至少一個場地有開的整點
const props = withDefaults(defineProps<{ types: string[], dates: string[], ranges?: OpenRange[], layout?: 'row' | 'sheet' }>(), { layout: 'row', ranges: () => [DEFAULT_RANGE] })
const model = defineModel<Filters>({ required: true })

// 可容納人數的選項；之後如果要依場地實際人數產生，改成後端回傳
const CAPACITIES = [0, 4, 10, 20]

const hourOptions = computed(() => bookableHours(model.value.date, new Date(), props.ranges))
const hoursOptions = computed(() => Array.from({ length: maxHours(model.value.hour, props.ranges) }, (_, i) => i + 1))

// 換日期後原本的開始時間可能已經過了；換開始時間後時數可能超過關門時間
watch(() => model.value.date, () => {
  if (!hourOptions.value.includes(model.value.hour) && hourOptions.value[0] !== undefined) model.value.hour = hourOptions.value[0]
})
watch(() => model.value.hour, () => {
  model.value.hours = Math.min(model.value.hours, maxHours(model.value.hour, props.ranges))
})

const id = useId()
const isRow = computed(() => props.layout === 'row')
</script>

<template>
  <div :class="isRow ? 'grid grid-cols-[repeat(5,1fr)_auto] gap-2.5' : 'grid grid-cols-2 gap-2.5'">
    <div class="field">
      <label :for="`${id}-d`">{{ isRow ? '日期' : '日期（30 天內）' }}</label>
      <select :id="`${id}-d`" v-model="model.date">
        <option v-for="d in dates" :key="d" :value="d">{{ formatSlotDate(d) }}</option>
      </select>
    </div>
    <div class="field">
      <label :for="`${id}-t`">開始時間</label>
      <select :id="`${id}-t`" v-model.number="model.hour">
        <option v-for="h in hourOptions" :key="h" :value="h">{{ formatHour(h) }}</option>
      </select>
    </div>
    <div class="field">
      <label :for="`${id}-h`">{{ isRow ? '時數' : '時數（1～3 小時）' }}</label>
      <select :id="`${id}-h`" v-model.number="model.hours">
        <option v-for="n in hoursOptions" :key="n" :value="n">{{ n }} 小時</option>
      </select>
    </div>
    <div class="field">
      <label :for="`${id}-k`">場地類型</label>
      <select :id="`${id}-k`" v-model="model.type">
        <option value="">全部</option>
        <option v-for="t in types" :key="t" :value="t">{{ t }}</option>
      </select>
    </div>
    <div class="field">
      <label :for="`${id}-p`">可容納人數</label>
      <select :id="`${id}-p`" v-model.number="model.capacity">
        <option v-for="c in CAPACITIES" :key="c" :value="c">{{ c ? `${c} 人以上` : '不限' }}</option>
      </select>
    </div>
    <label class="flex min-h-11 cursor-pointer items-center gap-2 px-3.5 font-bold">
      <input v-model="model.availableOnly" type="checkbox" class="size-[22px] accent-primary"> 只看空閒
    </label>
  </div>
</template>

<style scoped>
.field {
  position: relative; display: grid; gap: 2px; padding: 6px 12px; border-radius: 10px; background: #EEF5FF;
}
.field:focus-within { box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-ring) 35%, transparent); }
.field label { font-size: 12.5px; color: var(--color-muted-foreground); }
.field select {
  appearance: none; border: 0; background: transparent; padding: 0 18px 0 0; font-weight: 700; font-size: 16px;
  color: var(--color-foreground); cursor: pointer; outline: none; min-width: 0;
}
/* 下拉箭頭 */
.field::after {
  content: ""; position: absolute; right: 12px; bottom: 15px; width: 7px; height: 7px; pointer-events: none;
  border-right: 2px solid var(--color-muted-foreground); border-bottom: 2px solid var(--color-muted-foreground); transform: rotate(45deg);
}
</style>
