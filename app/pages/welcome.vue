<script setup lang="ts">
// 第一次登入（設計稿 docs/設計稿/第一次登入.html、功能清單 A1）。
// 三步：1 同意隱私權說明 → 2 填姓名和手機 → 3 要不要加入官方帳號好友（12/21）。
// 第 2 步送出時後端才建立帳號，所以按「不同意」或在前兩步離開都不會留下資料，下次登入從第 1 步重新開始（A1-Q3）。
// 第 3 步時已經完成註冊：按「先不要」或直接離開都可以預約，只是收不到前一天的 LINE 提醒（E2）。
// 已經是好友的人（先加好友才來註冊）不用再問，直接回到原本的頁面。
// 加好友是開新分頁到 LINE，加完由 LINE 通知後端記下來（POST /api/webhooks/line），這頁不用等。
import type { MeResponse } from '#shared/types/me'
import { normalizePhone } from '#shared/utils/phone'
import { safeRedirect } from '#shared/utils/redirect'

useHead({ title: '歡迎第一次來' })

const route = useRoute()
const { auth, login, logout } = useMe()
// 完成後要回到哪一頁；網址上的值任何人都能改，只接受站內路徑
const redirect = safeRedirect(route.query.redirect)

// 這一頁只給「LINE 登入了、還沒完成註冊」的人：
//   已經註冊的人 → 直接去原本要去的頁面
//   訪客（沒登入，或暫存身分過了 30 分鐘）→ 回首頁
if (auth.value.state === 'member') await navigateTo(redirect, { replace: true })
else if (auth.value.state === 'guest') await navigateTo('/', { replace: true })

const step = ref<1 | 2 | 3>(1)
const agree = ref(false)
const name = ref('')
const phone = ref('')
const errors = ref<{ name?: string, phone?: string }>({})
const failed = ref(false)
const sending = ref(false)

const STEPS = ['隱私權說明', '基本資料', '加入官方帳號']
// 第 3 步按過「加入好友」：另一個按鈕從「先不要」換成「完成」
const friendOpened = ref(false)
// 停在這頁超過 30 分鐘，暫存的 LINE 身分過期了：說明原因、請顧客重新登入。以前直接回首頁，不知道註冊成功了沒（12/22）
const expired = ref(false)
// 送出時有欄位填錯，焦點移到第一個填錯的欄位（用鍵盤、螢幕報讀軟體的人才知道要改哪裡）
const formEl = useTemplateRef<HTMLFormElement>('formEl')

// 換步驟後，焦點移到步驟列上目前那一步：不然焦點會掉回頁面最上面，用鍵盤、報讀軟體的人不知道換步驟了（12/22）
const stepsEl = useTemplateRef<HTMLElement>('stepsEl')
watch(step, () => stepsEl.value?.querySelector<HTMLElement>('[aria-current="step"]')?.focus(), { flush: 'post' })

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
    if (auth.value.state === 'member' && auth.value.is_line_friend) await navigateTo(redirect)
    else step.value = 3
  }
  catch (err: unknown) {
    const info = (err as { data?: { data?: { code?: string, errors?: Record<string, string> } } }).data?.data
    if (info?.code === 'VALIDATION_FAILED' && info.errors) {
      errors.value = info.errors
      focusFirstInvalid(formEl.value)
    }
    // 暫存身分過期了（超過 30 分鐘）：要重新用 LINE 登入
    else if (info?.code === 'UNAUTHENTICATED') {
      expired.value = true
      auth.value = { state: 'guest' }
    }
    else failed.value = true
  }
  finally {
    sending.value = false
  }
}
</script>

<template>
  <main v-if="expired" class="mx-auto w-[min(760px,100%-32px)] pb-16">
    <PageHead title="登入已經過期" description="註冊還沒完成，剛才填的資料沒有儲存。" />
    <NoticeBox tone="warn">
      <div class="grid justify-items-start gap-3">
        <p>LINE 登入後要在 30 分鐘內填完。請重新登入，再填一次。</p>
        <ActionButton kind="primary" @click="login(redirect)">重新登入</ActionButton>
      </div>
    </NoticeBox>
  </main>
  <main v-else-if="auth.state === 'onboarding' || step === 3" class="mx-auto w-[min(760px,100%-32px)] pb-16">
    <PageHead title="歡迎第一次來" description="完成三個步驟就能開始預約，之後登入不用再填。" />

    <AppPanel v-reveal class="reveal" body="white">
      <!-- 步驟列：做到哪一步（做完和正在做的是藍色） -->
      <ol ref="stepsEl" class="mb-[18px] grid grid-cols-3 gap-2">
        <li
          v-for="(label, i) in STEPS"
          :key="label"
          tabindex="-1"
          class="grid gap-2 text-[13px] font-bold outline-none"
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
      <form v-else-if="step === 2" ref="formEl" class="grid gap-4" novalidate @submit.prevent="submit">
        <FormField label="姓名" for="welcome-name" hint="會印在收據上，請填真實姓名。" :error="errors.name">
          <TextInput id="welcome-name" v-model="name" :invalid="!!errors.name" autocomplete="name" maxlength="50" />
        </FormField>
        <FormField label="手機號碼" for="welcome-phone" hint="10 碼數字，例如 0912345678。只用來聯絡預約相關的事，不會公開。" :error="errors.phone">
          <TextInput id="welcome-phone" v-model="phone" :invalid="!!errors.phone" inputmode="tel" autocomplete="tel" />
        </FormField>
        <NoticeBox v-if="failed" tone="error">送出失敗，請稍後再試一次。</NoticeBox>
        <div class="mt-1 flex items-center justify-between gap-3">
          <ActionButton kind="ghost" @click="step = 1">上一步</ActionButton>
          <ActionButton kind="primary" type="submit" :disabled="sending">{{ sending ? '送出中…' : '下一步' }}</ActionButton>
        </div>
      </form>

      <!-- 第 3 步：加入官方帳號好友（這時已經完成註冊） -->
      <div v-else>
        <h2 class="text-[20px] font-black">要不要加入官方帳號好友？</h2>
        <p class="mt-1.5 text-muted-foreground">加入後，每天 21:00 會用 LINE 提醒你隔天的場次，只推這一種，不會洗版。沒加入也能預約，只是收不到提醒。</p>
        <NoticeBox v-if="friendOpened" class="mt-4" tone="info">在 LINE 加入好友後，回到這裡按「完成」。</NoticeBox>
        <div class="mt-5 flex items-center justify-between gap-3">
          <ActionButton kind="ghost" @click="navigateTo(redirect)">{{ friendOpened ? '完成' : '先不要' }}</ActionButton>
          <LineFriendButton class="w-[160px]" @opened="friendOpened = true" />
        </div>
      </div>
    </AppPanel>
  </main>
</template>
