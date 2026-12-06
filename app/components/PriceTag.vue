<script setup lang="ts">
// 價格：數字用 Mulish 粗體、等寬數字（Stitch 設計稿 12/06）。unit 不傳就是「／小時」，傳空字串就不顯示單位。
const props = withDefaults(defineProps<{ amount: number, unit?: string, size?: 'md' | 'lg' }>(), { unit: '／小時', size: 'md' })
const text = computed(() => props.amount.toLocaleString('en-US'))
</script>

<template>
  <p class="flex items-baseline">
    <span class="font-num font-bold tabular-nums" :class="size === 'lg' ? 'text-[36px] leading-[48px] font-extrabold' : 'text-[26px] leading-9'">${{ text }}</span>
    <span v-if="unit" class="ml-1 text-muted-foreground">{{ unit }}</span>
  </p>
</template>
