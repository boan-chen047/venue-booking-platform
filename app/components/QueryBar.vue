<script setup lang="ts">
// 後台的查詢列（12/22 使用者要求：查詢做成一個共用模組，各頁只要給設定）。
// 由左到右：期間（年／月／日，或單一天）→ 下拉選單（狀態、操作人…）→ 關鍵字 → 搜尋。
//   期間、下拉一換就查；關鍵字按「搜尋」或 Enter 才查。條件都放在網址上（useQueryFilters）。
//   關鍵字是模糊搜尋：打一部分就找得到，不管大小寫、全形、空白、連字號（shared/utils/keyword.ts，各頁後端或畫面用同一份）。
// 要改查詢列的樣子或規則，改這裡（和 PeriodPicker、useQueryFilters）就好。
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import type { Period, PeriodFinest } from '#shared/utils/period'
import { todayTaipei } from '#shared/utils/slot'

export interface QuerySelect {
  /** 網址上的名稱，例如 status */
  key: string
  /** 給讀螢幕軟體的名稱，例如「狀態」 */
  label: string
  /** 不篩選時顯示的字，例如「全部狀態」 */
  all: string
  options: { value: string, label: string }[]
  /** 寬度（Tailwind class），預設 w-[140px] */
  width?: string
}

const props = defineProps<{
  /** 年／月／日：value 是後端回的實際期間（null 是全部）；finest 最細到哪一級；allowAll 年有「全部」；lastYear 年最晚到哪年（預設今年） */
  period?: { value: Period | null | undefined, finest?: PeriodFinest, allowAll?: boolean, lastYear?: number }
  /** 只看一天（預約總覽）：前一天、日期、後一天、今天；今天不寫進網址 */
  day?: { value: string }
  selects?: QuerySelect[]
  /** 關鍵字：placeholder 寫可以打什麼，例如「收據編號或姓名」 */
  search?: { placeholder: string, width?: string }
}>()

const { str, go, keyword } = useQueryFilters()

const DAY_MS = 24 * 3600e3
const shift = (days: number) => new Date(Date.parse(`${props.day!.value}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
const goDay = (d: string) => go({ date: d || todayTaipei() }, { date: todayTaipei() })
</script>

<template>
  <form class="flex flex-wrap items-end gap-2.5" role="search" @submit.prevent="go({ q: keyword.trim() })">
    <PeriodPicker v-if="period" :period="period.value" :finest="period.finest" :allow-all="period.allowAll" :last-year="period.lastYear" @change="go" />
    <div v-if="day" class="flex flex-wrap items-center gap-2">
      <ActionButton kind="ghost" class="h-11 w-11" aria-label="前一天" @click="goDay(shift(-1))"><ChevronLeft class="size-5" aria-hidden="true" /></ActionButton>
      <input class="tool-input" type="date" aria-label="日期" :value="day.value" @change="goDay(($event.target as HTMLInputElement).value)">
      <ActionButton kind="ghost" class="h-11 w-11" aria-label="後一天" @click="goDay(shift(1))"><ChevronRight class="size-5" aria-hidden="true" /></ActionButton>
      <ActionButton kind="primary" class="h-11 w-[72px]" @click="goDay(todayTaipei())">今天</ActionButton>
    </div>
    <select
      v-for="s in selects ?? []"
      :key="s.key"
      :class="['tool-input', s.width ?? 'w-[140px]']"
      :aria-label="s.label"
      :value="str(s.key)"
      @change="go({ [s.key]: ($event.target as HTMLSelectElement).value })"
    >
      <option value="">{{ s.all }}</option>
      <option v-for="o in s.options" :key="o.value" :value="o.value">{{ o.label }}</option>
    </select>
    <template v-if="search">
      <input v-model="keyword" :class="['tool-input font-medium', search.width ?? 'w-[200px]']" type="search" :aria-label="search.placeholder" :placeholder="search.placeholder">
      <ActionButton kind="ghost" type="submit" class="h-11 w-[72px]">搜尋</ActionButton>
    </template>
  </form>
</template>
