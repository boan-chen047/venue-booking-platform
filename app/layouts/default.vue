<script setup lang="ts">
// 顧客端版面：頂端列＋內容＋頁尾。後台另外用 layouts/admin.vue（左邊選單）。
// 頂端列下面是停權、禁約的提示（AccountNotice，12/21），登入後每一頁都看得到。
// 手機、平板上有固定底部列的頁面（definePageMeta({ bottomBar: true })），頁尾底下要留出底部列的高度，不然最後一行會被蓋住。
const route = useRoute()
</script>

<template>
  <div class="flex min-h-screen flex-col">
    <SiteHeader />
    <AccountNotice />
    <div class="flex-1">
      <slot />
    </div>
    <SiteFooter :class="route.meta.bottomBar ? 'pb-[96px] lg:pb-0' : undefined" />
  </div>
</template>
