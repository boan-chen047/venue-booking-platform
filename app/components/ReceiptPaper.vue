<script setup lang="ts">
// 收據的紙張樣式（設計稿 docs/設計稿/收據.html）。付款收據和退款收據共用，只差標題、欄位和印章。
defineProps<{
  title: string
  numberLabel: string
  number: string
  items: { label: string, value: string }[]
  totalLabel: string
  amount: number
  stamp: string
  footer: string
}>()
</script>

<template>
  <article class="relative overflow-hidden rounded-[6px] bg-white px-5 py-7 text-[#191B24] shadow-panel md:px-11 md:py-10 print:shadow-none">
    <div class="absolute inset-x-0 top-0 h-2 bg-gradient-to-r from-navy via-primary to-volt" aria-hidden="true" />

    <div class="mb-5 flex items-start justify-between gap-4 border-b-2 border-[#191B24] pb-4">
      <div>
        <h2 class="text-[24px] font-bold tracking-[.1em]">{{ title }}</h2>
        <p class="text-[#434656]">場地預約平台</p>
      </div>
      <p class="text-right text-[13px] text-[#434656]">
        {{ numberLabel }}
        <b class="block text-[18px] text-[#191B24]">{{ number }}</b>
      </p>
    </div>

    <dl class="grid grid-cols-[7em_1fr] gap-x-4 gap-y-3 text-[14.5px] md:grid-cols-[9em_1fr]">
      <template v-for="item in items" :key="item.label">
        <dt class="text-[#434656]">{{ item.label }}</dt>
        <dd class="m-0 font-bold">{{ item.value }}</dd>
      </template>
    </dl>

    <div class="mt-5 flex items-baseline justify-between border-t border-dashed border-[#C3C5D8] pt-4">
      <b>{{ totalLabel }}</b>
      <p class="text-[36px] font-extrabold tabular-nums leading-none">${{ amount.toLocaleString('en-US') }}</p>
    </div>

    <!-- 印章：手機上版面窄，會蓋到字，所以只在平板以上顯示 -->
    <div
      class="absolute right-11 bottom-[70px] hidden size-[110px] -rotate-12 place-items-center rounded-full border-[3px] border-[#B02F00] font-bold text-[#B02F00] opacity-75 md:grid"
      aria-hidden="true"
    >
      {{ stamp }}
    </div>

    <p class="mt-6 text-[12px] text-[#434656]">{{ footer }}</p>
  </article>
</template>
