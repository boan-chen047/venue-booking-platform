<script setup lang="ts">
// 第一次登入（設計稿 docs/設計稿/第一次登入.html、功能清單 A1）。
// 兩步：1 同意隱私權說明 → 2 填姓名和手機。第 2 步送出時後端才建立帳號，
// 所以按「不同意」或中途離開都不會留下資料，下次登入從第 1 步重新開始（A1-Q3）。
// 設計稿的第 3 步「加入官方帳號」等 LINE 官方帳號接上後再加。
import type { MeResponse } from '#shared/types/me'
import { normalizePhone } from '#shared/utils/phone'
import { safeRedirect } from '#shared/utils/redirect'

useHead({ title: '歡迎第一次來' })

const route = useRoute()
const { auth, logout } = useMe()
// 完成後要回到哪一頁；網址上的值任何人都能改，只接受站內路徑
const redirect = safeRedirect(route.query.redirect)

// 這一頁只給「LINE 登入了、還沒完成註冊」的人：
//   已經註冊的人 → 直接去原本要去的頁面
//   訪客（沒登入，或暫存身分過了 30 分鐘）→ 回首頁
if (auth.value.state === 'member') await navigateTo(redirect, { replace: true })
else if (auth.value.state === 'guest') await navigateTo('/', { replace: true })

const step = ref<1 | 2>(1)
const agree = ref(false)
const name = ref('')
const phone = ref('')
const errors = ref<{ name?: string, phone?: string }>({})
const failed = ref(false)
const sending = ref(false)

const STEPS = ['隱私權說明', '基本資料']
// 送出時有欄位填錯，焦點移到第一個填錯的欄位（用鍵盤、螢幕報讀軟體的人才知道要改哪裡）
const formEl = useTemplateRef<HTMLFormElement>('formEl')

async function decline() {
  // 不同意：清掉暫存的 LINE 身分，回首頁，還是訪客。資料庫沒有建立任何資料（A1）
  await logout()
  await navigateTo('/')
}

async function submit() {
  if (sending.value) return
  failed.value = false
  // 先在前端檢查，馬上告訴顧客哪裡不對；後端會用同一個函式再檢查一次
  const e: typeof errors.value = {}
  if (!name.value.trim()) e.name = '請輸入姓名'
  if (!normalizePhone(phone.value)) e.phone = '請輸入正確的手機號碼'
  errors.value = e
  if (e.name || e.phone) return focusFirstInvalid(formEl.value)

  sending.value = true
  try {
    auth.value = await $fetch<MeResponse>('/api/me/profile', {
      method: 'PUT',
      body: { agree: true, name: name.value, phone: phone.value },
    })
    await navigateTo(redirect)
  }
  catch (err: unknown) {
    const info = (err as { data?: { data?: { code?: string, errors?: Record<string, string> } } }).data?.data
    if (info?.code === 'VALIDATION_FAILED' && info.errors) {
      errors.value = info.errors
      focusFirstInvalid(formEl.value)
    }
    // 暫存身分過期了（超過 30 分鐘）：要重新用 LINE 登入
    else if (info?.code === 'UNAUTHENTICATED') await navigateTo('/')
    else failed.value = true
  }
  finally {
    sending.value = false
  }
}
</script>

<template>
  <main v-if="auth.state === 'onboarding'" class="mx-auto w-[min(760px,100%-32px)] pb-16">
    <PageHead title="歡迎第一次來" description="完成兩個步驟就能開始預約，之後登入不用再填。" />

    <AppPanel v-reveal class="reveal" body="white">
      <!-- 步驟列：做到哪一步（做完和正在做的是藍色） -->
      <ol class="mb-[18px] grid grid-cols-2 gap-2">
        <li
          v-for="(label, i) in STEPS"
          :key="label"
          class="grid gap-2 text-[13px] font-bold"
          :class="i + 1 === step ? 'text-foreground' : 'text-muted-foreground'"
          :aria-current="i + 1 === step ? 'step' : undefined"
        >
          <span class="h-1.5 rounded-full" :class="i + 1 <= step ? 'bg-primary' : 'bg-muted'" aria-hidden="true" />
          {{ i + 1 }}. {{ label }}
        </li>
      </ol>

      <!-- 第 1 步：隱私權說明 -->
      <div v-if="step === 1">
        <!-- tabindex：內容超過高度時可以用鍵盤捲動 -->
        <div class="max-h-[280px] overflow-auto rounded-md border border-border bg-soft px-[18px] py-4" tabindex="0" role="region" aria-label="隱私權說明內容">
          <PrivacyContent />
        </div>
        <label class="mt-4 flex min-h-11 cursor-pointer items-center gap-2.5 font-bold">
          <input v-model="agree" type="checkbox" class="size-[22px] accent-primary"> 我已閱讀並同意隱私權說明
        </label>
        <div class="mt-5 flex items-center justify-between gap-3">
          <ActionButton kind="ghost" @click="decline">不同意</ActionButton>
          <ActionButton kind="primary" :disabled="!agree" @click="step = 2">{{ agree ? '下一步' : '請先勾選同意' }}</ActionButton>
        </div>
      </div>

      <!-- 第 2 步：姓名、手機 -->
      <form v-else ref="formEl" class="grid gap-4" novalidate @submit.prevent="submit">
        <FormField label="姓名" for="welcome-name" hint="會印在收據上，請填真實姓名。" :error="errors.name">
          <TextInput id="welcome-name" v-model="name" :invalid="!!errors.name" autocomplete="name" maxlength="50" />
        </FormField>
        <FormField label="手機號碼" for="welcome-phone" hint="10 碼數字，例如 0912345678。只用來聯絡預約相關的事，不會公開。" :error="errors.phone">
          <TextInput id="welcome-phone" v-model="phone" :invalid="!!errors.phone" inputmode="tel" autocomplete="tel" />
        </FormField>
        <NoticeBox v-if="failed" tone="error">送出失敗，請稍後再試一次。</NoticeBox>
        <div class="mt-1 flex items-center justify-between gap-3">
          <ActionButton kind="ghost" @click="step = 1">上一步</ActionButton>
          <ActionButton kind="primary" type="submit" :disabled="sending">{{ sending ? '送出中…' : '完成註冊' }}</ActionButton>
        </div>
      </form>
    </AppPanel>
  </main>
</template>
