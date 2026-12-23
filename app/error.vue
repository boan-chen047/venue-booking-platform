<script setup lang="ts">
// 錯誤頁：找不到、登入過期、暫時讀不到。以前是 Nuxt 預設的英文黑底頁，沒有頁首也回不去（12/22 專案檢查）。
// 說明由丟錯誤的頁面給（app/utils/pageFailure.ts）；程式出錯等其他情況不顯示原始的英文訊息。
import type { NuxtError } from '#app'

const props = defineProps<{ error: NuxtError }>()
const { login } = useMe()

const kind = computed(() => (props.error.statusCode === 404 ? 'missing' : props.error.statusCode === 401 ? 'login' : props.error.statusCode === 429 ? 'busy' : 'broken'))
const HINT = {
  missing: '網址可能打錯了，或這個內容已經不在了。',
  login: '請重新登入，登入後會回到這一頁。',
  busy: '短時間內讀取太多次，暫停一下就會自動恢復。你的預約和付款資料沒有不見。',
  broken: '網站或網路暫時有問題，你的預約和付款資料沒有不見。請稍後再試一次。',
}
const FALLBACK = { missing: '找不到這一頁', login: '登入已經過期', busy: '操作太頻繁，請等一分鐘再試', broken: '暫時讀不到資料' }
// 只顯示我們自己寫的中文說明
const title = computed(() => (/[\u4e00-\u9fff]/.test(props.error.message) ? props.error.message : FALLBACK[kind.value]))
useHead({ title })

const reload = () => window.location.reload()
</script>

<template>
  <NuxtLayout name="default">
    <main class="mx-auto grid w-[min(640px,100%-32px)] justify-items-start gap-5 py-16">
      <p class="font-mono text-[14px] font-semibold text-muted-foreground">{{ error.statusCode }}</p>
      <h1 class="font-brand text-[clamp(28px,4vw,40px)] leading-tight font-extrabold">{{ title }}</h1>
      <p class="text-muted-foreground">{{ HINT[kind] }}</p>
      <div class="flex flex-wrap gap-3">
        <ActionButton v-if="kind === 'login'" kind="primary" @click="login()">重新登入</ActionButton>
        <ActionButton v-else-if="kind === 'broken' || kind === 'busy'" kind="primary" @click="reload">重新讀取</ActionButton>
        <ActionButton :kind="kind === 'missing' ? 'primary' : 'ghost'" @click="clearError({ redirect: '/' })">回首頁</ActionButton>
      </div>
    </main>
  </NuxtLayout>
</template>
