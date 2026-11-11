<script setup lang="ts">
// 面板：白色標題列＋淺色內容區，三層陰影。名稱用 AppPanel，避免跟之後的 shadcn 元件撞名。
withDefaults(defineProps<{ title?: string, body?: 'soft' | 'white' }>(), { body: 'soft' })
</script>

<template>
  <section class="overflow-hidden rounded-lg border border-border bg-card shadow-panel">
    <!-- flex-wrap：手機上右邊的東西（圖例、篩選）放不下就換到下一行，標題不會被擠成直的 -->
    <header v-if="title || $slots.actions" class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border px-[22px] py-[18px]">
      <h2 class="shrink-0 text-lg font-black">{{ title }}</h2>
      <slot name="actions" />
    </header>
    <div :class="['p-[22px]', body === 'soft' ? 'bg-soft' : 'bg-card']">
      <slot />
    </div>
  </section>
</template>
