<script setup lang="ts">
// 隱私權說明頁（頁尾的連結）。內容跟第一次登入時看到的是同一份。
useHead({ title: '隱私權說明' })
</script>

<template>
  <main class="mx-auto w-[min(760px,100%-32px)] pb-16">
    <PageHead title="隱私權說明" :crumbs="[{ label: '首頁', to: '/' }, { label: '隱私權說明' }]" />
    <AppPanel v-reveal class="reveal" body="white">
      <PrivacyContent />
    </AppPanel>
  </main>
</template>
