<script setup lang="ts">
// 讀不到資料時的說明＋「重新讀取」。以前後台各頁、選時段讀取失敗時整塊空白，看起來像沒有資料（12/22 專案檢查）。
// 登入過期（401）時重讀幾次都沒用，改成「重新登入」，登入完回到這一頁。
import type { NuxtError } from '#app'

defineProps<{
  /** 讀不到什麼，例如「付款記錄」 */
  what: string
  error?: NuxtError<unknown> | null
  /** 正在重新讀取 */
  busy?: boolean
}>()
defineEmits<{ retry: [] }>()
const { login } = useMe()
</script>

<template>
  <NoticeBox tone="error" data-testid="load-failed">
    <div class="grid justify-items-start gap-3">
      <template v-if="error?.statusCode === 401">
        <p>登入已經過期，請重新登入。</p>
        <ActionButton kind="primary" size="sm" @click="login()">重新登入</ActionButton>
      </template>
      <template v-else>
        <p>暫時讀不到{{ what }}，資料沒有不見。請再試一次。</p>
        <ActionButton kind="ghost" size="sm" :disabled="busy" @click="$emit('retry')">{{ busy ? '讀取中…' : '重新讀取' }}</ActionButton>
      </template>
    </div>
  </NoticeBox>
</template>
