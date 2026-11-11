<script setup lang="ts">
// 標籤＋值的清單：預約摘要、收據、會員資料都用這個。
defineProps<{ items: { label: string, value: string }[] }>()
</script>

<template>
  <dl class="grid grid-cols-[7em_1fr] gap-x-4 gap-y-2.5 text-[15.5px]">
    <template v-for="item in items" :key="item.label">
      <dt class="text-muted-foreground">{{ item.label }}</dt>
      <dd class="m-0 font-bold">{{ item.value }}</dd>
    </template>
  </dl>
</template>
