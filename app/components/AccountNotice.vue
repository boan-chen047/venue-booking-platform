<script setup lang="ts">
// 停權、禁約的提示（A1 規則 4、02「停權、禁約中的人照樣能登入…登入後先讓他看到原因，不用等到送出預約被擋才知道」）。
// 放在顧客端版面頂端列下面（layouts/default.vue），登入後不管回到哪一頁都看得到；個人資料頁原本的兩段提示 12/21 改由這裡顯示。
// 資料來自 GET /api/me：suspended_reason 不是 null 就是停權中（原因可能是空字串）；banned_until 只有還沒到期的才會回來。
// 停權比禁約嚴重，兩個都有時只顯示停權。
// 未付款禁約的句子照 A1 情境，取消太多次的照 C2 情境（「目前不能預約」「一天內取消太多次」）；停權的句子是實作時寫的（決策紀錄 12/21）。
const { me } = useMe()

const bannedUntil = computed(() => (me.value?.banned_until ? dateTimeText(me.value.banned_until) : null))
</script>

<template>
  <div v-if="me && (me.suspended_reason !== null || bannedUntil)" class="mx-auto mt-4 w-[min(1280px,100%-32px)] md:w-[min(1280px,100%-48px)] print:hidden" data-testid="account-notice">
    <NoticeBox v-if="me.suspended_reason !== null" tone="error">
      <b>帳號已被停權，不能新增預約。</b>
      <template v-if="me.suspended_reason">停權原因：{{ me.suspended_reason }}。</template>
      已付款的預約照常保留，可以到「我的預約」查看。
    </NoticeBox>
    <NoticeBox v-else tone="warn">
      <b v-if="me.ban_reason === 'cancel_limit'">因一天內取消太多次，目前不能預約，到 {{ bannedUntil }} 為止</b>
      <b v-else>因未付款累計 3 次，禁止預約到 {{ bannedUntil }}</b>。已付款的預約照常保留，可以到「我的預約」查看。
    </NoticeBox>
  </div>
</template>
