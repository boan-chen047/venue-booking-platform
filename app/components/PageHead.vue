<script setup lang="ts">
// 頁面標題：麵包屑、標題、說明；右邊可以放工具列（後台的日期、篩選）。樣式照 Stitch 設計稿 12/06
import type { RouteLocationRaw } from 'vue-router'
import { ChevronRight } from '@lucide/vue'

defineProps<{
  title: string
  description?: string
  crumbs?: { label: string, to?: RouteLocationRaw }[]
}>()
</script>

<template>
  <div class="flex flex-wrap items-end justify-between gap-4 pt-8 pb-6">
    <div>
      <nav v-if="crumbs?.length" class="flex flex-wrap items-center gap-1 text-muted-foreground" aria-label="麵包屑">
        <template v-for="(c, i) in crumbs" :key="i">
          <ChevronRight v-if="i > 0" class="size-4" aria-hidden="true" />
          <!-- 上下加內距讓可點範圍到 32px 高，再用負邊距抵掉，版面不變 -->
          <NuxtLink v-if="c.to" :to="c.to" class="-my-1.5 inline-block py-1.5 hover:text-primary">{{ c.label }}</NuxtLink>
          <span v-else class="font-semibold text-foreground">{{ c.label }}</span>
        </template>
      </nav>
      <h1 class="mt-2 font-brand text-[clamp(28px,4vw,40px)] leading-tight font-extrabold tracking-[-0.5px]">{{ title }}</h1>
      <p v-if="description" class="mt-1.5 max-w-[40em] text-muted-foreground">{{ description }}</p>
    </div>
    <slot />
  </div>
</template>
