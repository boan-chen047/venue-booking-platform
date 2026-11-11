<script setup lang="ts">
// 價格：數字用 Barlow Condensed 斜體，像計分板。unit 不傳就是「／小時」，傳空字串就不顯示單位。
const props = withDefaults(defineProps<{ amount: number, unit?: string, size?: 'md' | 'lg' }>(), { unit: '／小時', size: 'md' })
const text = computed(() => props.amount.toLocaleString('en-US'))
</script>

<template>
  <p class="flex items-baseline gap-0.5">
    <span class="font-num font-bold" :class="size === 'lg' ? 'text-2xl' : 'text-lg'">$</span>
    <span class="font-num font-extrabold italic leading-none" :class="size === 'lg' ? 'text-[44px]' : 'text-[32px]'">{{ text }}</span>
    <span v-if="unit" class="ml-1 text-sm text-muted-foreground">{{ unit }}</span>
  </p>
</template>
