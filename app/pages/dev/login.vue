<script setup lang="ts">
// 開發用的登入頁：選一個假的 LINE 使用者，不用真的操作 LINE。
// 只在開發模式（pnpm dev）看得到；正式環境當成沒有這一頁。
// 背後呼叫 /api/auth/dev-login，之後的流程跟真的 LINE 登入一樣。
import { safeRedirect } from '#shared/utils/redirect'

if (!import.meta.dev) throw createError({ statusCode: 404, statusMessage: 'Page Not Found', fatal: true })
useHead({ title: '開發用登入' })

const route = useRoute()
const redirect = safeRedirect(route.query.redirect)

// 新顧客每次用不同的編號，才會每次都是「第一次登入」
const fresh = useState('dev-login-fresh', () => `dev-new-${Date.now().toString(36)}`)

const PEOPLE = computed(() => [
  { id: 'dev-customer', name: '王小明', note: '老顧客（範例資料裡已經註冊好）' },
  { id: 'dev-admin', name: '場館管理員', note: '管理者（範例資料裡已經註冊好）' },
  { id: fresh.value, name: '陳小美', note: '新顧客，會進到第一次登入的畫面' },
])

const href = (p: { id: string, name: string }) =>
  `/api/auth/dev-login?line_user_id=${encodeURIComponent(p.id)}&name=${encodeURIComponent(p.name)}&redirect=${encodeURIComponent(redirect)}`
</script>

<template>
  <main class="mx-auto w-[min(760px,100%-32px)] pb-16">
    <PageHead title="開發用登入" description="選一個假的 LINE 使用者。只在開發模式有這一頁，正式環境會導去真的 LINE 登入。" />
    <AppPanel body="white">
      <ul class="grid gap-3">
        <li v-for="p in PEOPLE" :key="p.id" class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border px-4 py-3">
          <div class="min-w-0">
            <p class="font-bold">{{ p.name }}</p>
            <p class="text-[13px] text-muted-foreground">{{ p.note }}</p>
          </div>
          <!-- 用 a 不用 NuxtLink：這是後端的網址，要讓瀏覽器整頁跳過去 -->
          <a
            :href="href(p)"
            class="inline-flex h-[46px] w-[112px] items-center justify-center rounded-md bg-primary font-bold text-white hover:bg-primary-hover"
          >登入</a>
        </li>
      </ul>
      <p class="mt-4 text-[13px] text-muted-foreground">登入後會回到：<code>{{ redirect }}</code></p>
    </AppPanel>
  </main>
</template>
