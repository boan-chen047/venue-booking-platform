<script setup lang="ts">
// 後台頁面上方的大數字（今天已付款幾場、本月已收款…）。alert：要處理的數字用紅色。
defineProps<{ label: string, value: string, alert?: boolean }>()
</script>

<template>
  <div class="rounded-lg border border-border bg-card px-[22px] py-5 shadow-panel">
    <p class="text-sm font-bold text-muted-foreground">{{ label }}</p>
    <p :class="['mt-1 text-[40px] font-extrabold italic leading-[1.1]', alert && 'text-[#B3261E]']">{{ value }}</p>
  </div>
</template>
