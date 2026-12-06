<script setup lang="ts">
// 提示框：一般（藍）、警告（黃）、錯誤（紅）。樣式照 Stitch 設計稿 12/06：淺底、圓角、前面一個圖示
import { CircleAlert, Info, TriangleAlert } from '@lucide/vue'

const props = withDefaults(defineProps<{ tone?: 'info' | 'warn' | 'error' }>(), { tone: 'info' })
const look = computed(() => ({
  info: { box: 'bg-field border-transparent', icon: Info, color: 'text-primary' },
  warn: { box: 'bg-[#FFF1CC] border-[#FFB300]', icon: TriangleAlert, color: 'text-[#7A4D00]' },
  error: { box: 'bg-error-container border-[#F2B8B5]', icon: CircleAlert, color: 'text-destructive' },
}[props.tone]))
</script>

<template>
  <div :class="['flex gap-2 rounded-md border px-4 py-3 text-[14px]', look.box]" :role="tone === 'error' ? 'alert' : 'status'">
    <component :is="look.icon" :class="['mt-0.5 size-5 shrink-0', look.color]" aria-hidden="true" />
    <div><slot /></div>
  </div>
</template>
