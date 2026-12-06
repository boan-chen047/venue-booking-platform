<script setup lang="ts">
// 狀態標籤：後端只傳狀態代碼，中文和顏色只在這裡對照（04 第六章（三））。
// 寬高固定；膠囊形、實心色塊（Stitch 設計稿 12/06），前面一個小圖示。
// 刻意比按鈕矮、形狀也不同（按鈕是圓角方塊），一眼看得出這是「狀態」不是「按鈕」。
import type { StatusCode } from '#shared/types/status'
import { CircleCheck, CircleSlash, Clock, Timer, TriangleAlert, Undo2 } from '@lucide/vue'
import type { Component } from 'vue'

type Tone = 'green' | 'amber' | 'blue' | 'gray' | 'orange' | 'red'

const MAP: Record<StatusCode, [label: string, tone: Tone]> = {
  free: ['空閒', 'green'], held: ['保留中', 'amber'], mine: ['你的保留', 'blue'], booked: ['已預約', 'gray'], closed: ['暫停開放', 'gray'], outside: ['非開放時段', 'gray'],
  pending: ['待付款', 'amber'], payment_confirming: ['付款確認中', 'amber'], paid: ['已付款', 'green'], cancelling: ['取消中', 'orange'],
  cancelled: ['已取消', 'gray'], expired: ['已失效', 'gray'], refund_pending: ['待退款', 'orange'], done: ['已完成', 'gray'],
  processing: ['處理中', 'blue'], confirming: ['確認中', 'amber'], succeeded: ['退款成功', 'green'], failed: ['退款失敗', 'red'],
}
const TONES: Record<Tone, string> = {
  green: 'bg-free-bg text-free-fg',
  amber: 'bg-hold-bg text-hold-fg',
  blue: 'bg-mine-bg text-mine-fg',
  gray: 'bg-off-bg text-off-fg',
  orange: 'bg-warn-bg text-warn-fg',
  red: 'bg-destructive text-destructive-foreground',
}
const ICONS: Record<Tone, Component> = { green: CircleCheck, amber: Clock, blue: Timer, gray: CircleSlash, orange: Undo2, red: TriangleAlert }

const props = withDefaults(defineProps<{ status: StatusCode, size?: 'md' | 'sm' }>(), { size: 'md' })
const label = computed(() => MAP[props.status][0])
const tone = computed(() => MAP[props.status][1])
</script>

<template>
  <span
    :class="[
      'inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full font-semibold',
      size === 'md' ? 'h-[var(--chip-h)] w-[var(--chip-w)] text-[13px]' : 'h-7 w-24 text-[12px]',
      TONES[tone],
    ]"
  ><component :is="ICONS[tone]" class="size-3.5 shrink-0" aria-hidden="true" />{{ label }}</span>
</template>
