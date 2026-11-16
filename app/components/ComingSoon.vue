<script setup lang="ts">
// 「這個功能還沒開放」的提示。畫面先做好、後端動作還沒做的地方都放這個，
// 顧客和管理者才知道按鈕為什麼按不了；功能做好時把它拿掉。
</script>

<template>
  <NoticeBox tone="warn"><b>尚未開放。</b><slot>這個功能還在製作中。</slot></NoticeBox>
</template>
