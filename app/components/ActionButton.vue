<script setup lang="ts">
// 按鈕：寬高固定，只換文字和種類（04 第六章：按鈕大小不跟著字數變）。
// 傳 to 就是連結（NuxtLink），不傳就是 <button>。
// 樣式照 Stitch 設計稿 12/06：圓角方塊、半粗字；預約是磚紅、一般動作是主色藍、次要動作是淺底加外框。
import type { RouteLocationRaw } from 'vue-router'
import { cn } from '@/lib/utils'

type Kind = 'book' | 'primary' | 'ghost' | 'danger' | 'line'
type Size = 'md' | 'lg' | 'wide' | 'sm'

const props = withDefaults(defineProps<{
  kind?: Kind
  size?: Size
  to?: RouteLocationRaw
  type?: 'button' | 'submit'
  disabled?: boolean
  class?: string
}>(), { kind: 'primary', size: 'md', type: 'button' })

const kinds: Record<Kind, string> = {
  book: 'bg-book text-white hover:bg-book-hover',                      // 預約、送出並前往付款
  primary: 'bg-primary text-primary-foreground hover:bg-primary-hover', // 繼續付款、儲存
  danger: 'bg-destructive text-white hover:bg-[#981414]',              // 所有刪除、取消並退款（12/22 使用者要求：刪除一律用這個紅）
  line: 'bg-[#07A04A] text-white hover:bg-[#068A40]',                   // 加入好友（LINE 綠調暗一階）
  ghost: 'bg-field text-foreground border border-border hover:bg-muted',
}
const sizes: Record<Size, string> = {
  md: 'w-[var(--btn-w)] h-[var(--btn-h)] text-[15px]',
  sm: 'w-24 h-11 text-[14px]', // 小按鈕也至少 44px 高（手機觸控，12/07 審查）
  lg: 'w-[220px] h-[52px] text-[16px]',
  wide: 'w-full h-[var(--btn-h)] text-[15px]',
}

const classes = computed(() => cn(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-semibold whitespace-nowrap select-none no-underline',
  'transition-[background-color,transform] duration-[120ms] ease-out active:translate-y-px',
  'focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring',
  props.kind !== 'ghost' && 'border-0 shadow-soft',
  kinds[props.kind],
  sizes[props.size],
  // 停用時一般按鈕變灰；刪除類的保留淡紅色，看得出是刪除、只是現在不能按（12/22 使用者要求）
  props.disabled && (props.kind === 'danger'
    ? 'pointer-events-none border-0 bg-destructive/40 text-white shadow-none'
    : 'pointer-events-none border-0 bg-surface-high text-muted-foreground shadow-none'),
  props.class,
))
</script>

<template>
  <NuxtLink v-if="to && !disabled" :to="to" :class="classes"><slot /></NuxtLink>
  <button v-else :type="type" :disabled="disabled" :class="classes"><slot /></button>
</template>
