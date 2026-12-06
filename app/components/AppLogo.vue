<script setup lang="ts">
// 站標：主色圓角方塊裡一支球拍（Stitch 設計稿 12/06）。tone="volt"：後台深藍側欄用的螢光綠版本
withDefaults(defineProps<{ tone?: 'primary' | 'volt' }>(), { tone: 'primary' })
</script>

<template>
  <span
    class="grid size-9 shrink-0 place-items-center rounded-md"
    :class="tone === 'volt' ? 'bg-volt text-volt-foreground' : 'bg-primary text-primary-foreground'"
    aria-hidden="true"
  >
    <svg viewBox="0 0 24 24" class="size-[22px]" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <ellipse cx="10" cy="9" rx="6" ry="6.5" transform="rotate(-45 10 9)" />
      <path d="M7 6.5l6 6M6.8 10.6l3.8-3.8M9.6 12.6l3-3" stroke-width="1.3" />
      <path d="M14.3 13.6l5.2 5.2" stroke-width="2.6" />
      <circle cx="18.5" cy="6" r="2" fill="currentColor" stroke="none" />
    </svg>
  </span>
</template>
