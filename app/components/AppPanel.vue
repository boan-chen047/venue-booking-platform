<script setup lang="ts">
// 面板：標題列＋內容區，淡外框、很淡的陰影（Stitch 設計稿 12/06）。名稱用 AppPanel，避免跟之後的 shadcn 元件撞名。
withDefaults(defineProps<{ title?: string, body?: 'soft' | 'white' }>(), { body: 'soft' })
</script>

<template>
  <section class="overflow-hidden rounded-lg border border-border bg-card shadow-panel">
    <!-- flex-wrap：手機上右邊的東西（圖例、篩選）放不下就換到下一行，標題不會被擠成直的 -->
    <header v-if="title || $slots.actions" class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border px-6 py-4">
      <h2 class="shrink-0 font-brand text-[20px] leading-[30px] font-bold">{{ title }}</h2>
      <slot name="actions" />
    </header>
    <div :class="['p-6', body === 'soft' ? 'bg-soft' : 'bg-card']">
      <slot />
    </div>
  </section>
</template>
