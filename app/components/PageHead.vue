<script setup lang="ts">
// 頁面標題：麵包屑、標題、說明；右邊可以放工具列（後台的日期、篩選）。
import type { RouteLocationRaw } from 'vue-router'

defineProps<{
  title: string
  description?: string
  crumbs?: { label: string, to?: RouteLocationRaw }[]
}>()
</script>

<template>
  <div class="flex flex-wrap items-end justify-between gap-4 pt-9 pb-5">
    <div>
      <nav v-if="crumbs?.length" class="text-sm text-muted-foreground" aria-label="麵包屑">
        <template v-for="(c, i) in crumbs" :key="i">
          <span v-if="i > 0" class="px-2">/</span>
          <!-- 上下加內距讓可點範圍到 32px 高，再用負邊距抵掉，版面不變 -->
          <NuxtLink v-if="c.to" :to="c.to" class="-my-1.5 inline-block py-1.5 hover:text-[#0A5EB8]">{{ c.label }}</NuxtLink>
          <span v-else>{{ c.label }}</span>
        </template>
      </nav>
      <h1 class="mt-1 text-[clamp(28px,4vw,38px)] font-black leading-tight">{{ title }}</h1>
      <p v-if="description" class="mt-1.5 max-w-[40em] text-muted-foreground">{{ description }}</p>
    </div>
    <slot />
  </div>
</template>
