<script setup lang="ts">
// 狀態標籤：後端只傳狀態代碼，中文和顏色只在這裡對照（04 第六章（三））。
// 寬高固定；膠囊形、沒有外框，前面一個同色系圓點、深色字。
// 刻意比按鈕矮、形狀也不同（按鈕是圓角方塊），一眼看得出這是「狀態」不是「按鈕」。

import type { StatusCode } from '#shared/types/status'

type Tone = 'green' | 'amber' | 'blue' | 'gray' | 'orange' | 'red'

const MAP: Record<StatusCode, [label: string, tone: Tone]> = {
  free: ['空閒', 'green'], held: ['保留中', 'amber'], mine: ['你的保留', 'blue'], booked: ['已預約', 'gray'], closed: ['暫停開放', 'gray'], outside: ['非開放時段', 'gray'],
  pending: ['待付款', 'amber'], payment_confirming: ['付款確認中', 'amber'], paid: ['已付款', 'green'], cancelling: ['取消中', 'orange'],
  cancelled: ['已取消', 'gray'], expired: ['已失效', 'gray'], refund_pending: ['待退款', 'orange'], done: ['已完成', 'gray'],
  processing: ['處理中', 'blue'], confirming: ['確認中', 'amber'], succeeded: ['退款成功', 'green'], failed: ['退款失敗', 'red'],
}
const TONES: Record<Tone, string> = {
  green: 'bg-free-bg border-free-bd text-free-fg',
  amber: 'bg-hold-bg border-hold-bd text-hold-fg',
  blue: 'bg-mine-bg border-mine-bd text-mine-fg',
  gray: 'bg-off-bg border-off-bd text-off-fg',
  orange: 'bg-[#FFD7BE] border-[#F08A4B] text-[#7A3A12]',
  red: 'bg-[#F8C9C5] border-[#D9645B] text-[#7E1F1A]',
}

const props = withDefaults(defineProps<{ status: StatusCode, size?: 'md' | 'sm' }>(), { size: 'md' })
const label = computed(() => MAP[props.status][0])
const tone = computed(() => TONES[MAP[props.status][1]])
</script>

<template>
  <span
    :class="[
      'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-bold',
      size === 'md' ? 'h-[var(--chip-h)] w-[var(--chip-w)] text-[15px]' : 'h-7 w-24 text-[13px]',
      tone,
    ]"
  ><i class="size-2 rounded-full bg-current opacity-70" aria-hidden="true" />{{ label }}</span>
</template>
