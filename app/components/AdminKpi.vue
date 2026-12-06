<script setup lang="ts">
// 後台頁面上方的大數字（今天已付款幾場、本月已收款…）。樣式照 Stitch 設計稿 12/06：左上標籤、右上圖示、下面大數字。
// alert：要處理的數字用紅色。tone：數字的顏色（預約總覽的「等待付款」用磚紅、「使用率」用主色）。
// 數字右邊、下面可以放補充（#extra：說明文字、進度條）
import type { Component } from 'vue'

withDefaults(defineProps<{ label: string, value: string, alert?: boolean, icon?: Component, tone?: 'default' | 'primary' | 'book' | 'success' }>(), { tone: 'default' })
const COLOR = { default: 'text-foreground', primary: 'text-primary', book: 'text-book', success: 'text-success' } as const
</script>

<template>
  <div class="flex h-full flex-col justify-between gap-4 rounded-lg border border-border bg-card p-6 shadow-panel">
    <div class="flex items-center justify-between gap-2">
      <p class="font-semibold text-muted-foreground">{{ label }}</p>
      <span v-if="icon" class="grid size-9 shrink-0 place-items-center rounded-md bg-field" :class="COLOR[tone === 'default' ? 'success' : tone]" aria-hidden="true">
        <component :is="icon" class="size-5" />
      </span>
    </div>
    <div>
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <p :class="['font-num text-[36px] leading-[48px] font-extrabold tabular-nums', alert ? 'text-destructive' : COLOR[tone]]">{{ value }}</p>
        <slot name="side" />
      </div>
      <slot />
    </div>
  </div>
</template>
