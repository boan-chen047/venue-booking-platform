<script setup lang="ts">
// 提示框：一般（藍）、警告（黃）、錯誤（紅）。
import { CircleAlert, Info, TriangleAlert } from '@lucide/vue'

const props = withDefaults(defineProps<{ tone?: 'info' | 'warn' | 'error' }>(), { tone: 'info' })
const look = computed(() => ({
  info: { box: 'bg-[#E8F1FC] border-[#9CC7F5]', icon: Info, color: 'text-[#0A5EB8]' },
  warn: { box: 'bg-[#FFF3D6] border-[#EDB13A]', icon: TriangleAlert, color: 'text-[#8A5600]' },
  error: { box: 'bg-[#FDECEA] border-[#D9645B]', icon: CircleAlert, color: 'text-[#B3261E]' },
}[props.tone]))
</script>

<template>
  <div :class="['flex gap-3 rounded-[14px] border px-4 py-3.5 text-[15px]', look.box]" :role="tone === 'error' ? 'alert' : 'status'">
    <component :is="look.icon" :class="['mt-0.5 size-[22px] shrink-0', look.color]" aria-hidden="true" />
    <div><slot /></div>
  </div>
</template>
