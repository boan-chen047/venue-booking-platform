<script setup lang="ts">
// 篩選欄位（04 第六章（一））：欄位只寫一次，電腦版直接排一排（layout="row"），
// 手機、平板放進從下方滑出的面板（layout="sheet"）。改了欄位不會馬上查詢，由頁面決定什麼時候套用。
// 11/30 拿掉「時數」：卡片一律看開始時間那 1 小時，要打幾小時到選時段頁再選（使用者決定，見決策紀錄）。
import { DEFAULT_RANGE, bookableHours, formatHour, formatSlotDate, type OpenRange } from '#shared/utils/slot'

export interface Filters {
  date: string
  hour: number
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

// 換日期後原本的開始時間可能已經過了；開著篩選面板時場地的開放時間變了（後端重新查詢回來）：開始時間夾回還能選的
watch([() => model.value.date, () => props.ranges], () => {
  if (!hourOptions.value.includes(model.value.hour) && hourOptions.value[0] !== undefined) model.value.hour = hourOptions.value[0]
}, { deep: true })

const id = useId()
const isRow = computed(() => props.layout === 'row')
</script>

<template>
  <div :class="isRow ? 'grid grid-cols-[repeat(4,1fr)_auto] items-end gap-4' : 'grid grid-cols-2 gap-3'">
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
    <label class="flex min-h-11 cursor-pointer items-center gap-2 px-1 font-semibold">
      <input v-model="model.availableOnly" type="checkbox" class="size-5 rounded-sm accent-primary"> 只看空閒
    </label>
  </div>
</template>

<style scoped>
/* 樣式照 Stitch 設計稿 12/06：標籤在上、下拉框加外框。底色跟卡片同色（12/07 使用者不要設計稿的灰底） */
.field { position: relative; display: grid; gap: 4px; min-width: 0; }
.field label { font-size: 13px; font-weight: 600; color: var(--color-muted-foreground); }
.field select {
  appearance: none; height: 44px; padding: 0 36px 0 12px; border: 1px solid var(--color-border); border-radius: var(--radius-md);
  background: var(--color-card); font-size: 16px; color: var(--color-foreground); cursor: pointer; min-width: 0;
}
.field select:focus-visible { outline: 3px solid var(--color-ring); outline-offset: 1px; }
/* 下拉箭頭 */
.field::after {
  content: ""; position: absolute; right: 14px; bottom: 18px; width: 7px; height: 7px; pointer-events: none;
  border-right: 2px solid var(--color-muted-foreground); border-bottom: 2px solid var(--color-muted-foreground); transform: rotate(45deg);
}
</style>
