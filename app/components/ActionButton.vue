<script setup lang="ts">
// 按鈕：寬高固定，只換文字和種類（04 第六章：按鈕大小不跟著字數變）。
// 傳 to 就是連結（NuxtLink），不傳就是 <button>。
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
  book: 'bg-destructive text-white hover:bg-[#AF3D36]',        // 預約：紅
  primary: 'bg-primary text-white hover:bg-[#0A5EB8]',         // 繼續付款、儲存
  danger: 'bg-destructive text-white hover:bg-[#AF3D36]',      // 取消並退款、刪除帳號
  line: 'bg-[#07A04A] text-white hover:bg-[#068A40]',           // 加入好友（LINE 綠調暗一階）
  ghost: 'bg-card text-foreground border-[1.5px] border-border hover:border-[#AFC0D6] shadow-[inset_0_-2px_0_rgb(16_40_80/.06)]',
}
const sizes: Record<Size, string> = {
  md: 'w-[var(--btn-w)] h-[var(--btn-h)] text-base',
  sm: 'w-24 h-10 text-[15px]',
  lg: 'w-[220px] h-[52px] text-[17px]',
  wide: 'w-full h-[var(--btn-h)] text-base',
}

const classes = computed(() => cn(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-black whitespace-nowrap select-none',
  'shadow-[inset_0_-3px_0_rgb(0_0_0/.18)] transition-[background-color,transform] active:translate-y-px',
  'focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring',
  props.kind !== 'ghost' && 'border-0',
  kinds[props.kind],
  sizes[props.size],
  props.disabled && 'pointer-events-none bg-[#C3CCD8] text-white shadow-none',
  props.class,
))
</script>

<template>
  <NuxtLink v-if="to && !disabled" :to="to" :class="classes"><slot /></NuxtLink>
  <button v-else :type="type" :disabled="disabled" :class="classes"><slot /></button>
</template>
