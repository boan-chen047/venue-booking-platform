<script setup lang="ts">
// 個人資料（設計稿 docs/設計稿/個人資料.html、功能清單 A1、A2）。
//   基本資料：平常只顯示，按「編輯」才換成輸入框；儲存用 PUT /api/me/profile（已經可以用）
//   LINE 提醒（12/21）：還沒加入好友的顯示「加入好友」，連到官方帳號（開新分頁）；
//     加好友後 LINE 通知後端記下來，回到這一頁時重新讀一次自己的資料，狀態就會換成「已經加入」
//   刪除帳號（12/21，A2）：按下去先問 GET /api/me/deletion，還有沒處理完的預約、退款就列出來；
//     都處理完才打開確認視窗，確認後 DELETE /api/me，所有裝置登出、回到首頁
//   停權、禁約的提示 12/21 起在版面頂端（components/AccountNotice.vue），每一頁都有，這裡不再另外顯示
import type { AccountOpenItem, DeletionCheck, MeResponse } from '#shared/types/me'
import { openItemText } from '#shared/utils/accountDeletion'
import { normalizePhone } from '#shared/utils/phone'

definePageMeta({ middleware: 'member' })
useHead({ title: '個人資料' })

const { auth, me, refresh } = useMe()

// 按過「加入好友」後，回到這個分頁時重讀一次自己的資料（LINE 的通知通常幾秒內就到）
const friendOpened = ref(false)
function refreshAfterFriend() {
  if (friendOpened.value && document.visibilityState === 'visible') refresh()
}
onMounted(() => document.addEventListener('visibilitychange', refreshAfterFriend))
onBeforeUnmount(() => document.removeEventListener('visibilitychange', refreshAfterFriend))

const editing = ref(false)
const name = ref('')
const phone = ref('')
const errors = ref<{ name?: string, phone?: string }>({})
const failed = ref(false)
const saved = ref(false)
const sending = ref(false)
// 送出時有欄位填錯，焦點移到第一個填錯的欄位（用鍵盤、螢幕報讀軟體的人才知道要改哪裡）
const formEl = useTemplateRef<HTMLFormElement>('formEl')

/** 0912345678 → 0912-345-678 */
const phoneText = computed(() => (me.value ? me.value.phone.replace(/^(\d{4})(\d{3})(\d{3})$/, '$1-$2-$3') : ''))

function startEdit() {
  name.value = me.value?.name ?? ''
  phone.value = me.value?.phone ?? ''
  errors.value = {}
  failed.value = false
  saved.value = false
  editing.value = true
}

// ── 刪除帳號 ──
const openItems = ref<AccountOpenItem[] | null>(null)
const confirmOpen = ref(false)
const deleting = ref(false)
const deleteFailed = ref(false)

function itemsOf(err: unknown): AccountOpenItem[] | null {
  const info = (err as { data?: { data?: { code?: string, items?: AccountOpenItem[] } } }).data?.data
  return info?.code === 'HAS_ACTIVE_ITEMS' ? info.items ?? [] : null
}

async function startDelete() {
  if (deleting.value) return
  deleteFailed.value = false
  deleting.value = true
  try {
    const r = await $fetch<DeletionCheck>('/api/me/deletion')
    openItems.value = r.items.length ? r.items : null
    confirmOpen.value = !r.items.length
  }
  catch {
    deleteFailed.value = true
  }
  finally {
    deleting.value = false
  }
}

async function confirmDelete() {
  if (deleting.value) return
  deleting.value = true
  try {
    await $fetch('/api/me', { method: 'DELETE' })
    confirmOpen.value = false
    auth.value = { state: 'guest' }
    await navigateTo('/')
  }
  catch (err) {
    confirmOpen.value = false
    // 打開視窗之後才出現沒處理完的（例如剛好收到付款通知）：一樣列出來
    const items = itemsOf(err)
    if (items) openItems.value = items
    else deleteFailed.value = true
  }
  finally {
    deleting.value = false
  }
}

async function save() {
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
    // 回來的是更新後的自己，頁首的名字會跟著變
    auth.value = await $fetch<MeResponse>('/api/me/profile', { method: 'PUT', body: { name: name.value, phone: phone.value } })
    editing.value = false
    saved.value = true
  }
  catch (err: unknown) {
    const info = (err as { data?: { data?: { code?: string, errors?: Record<string, string> } } }).data?.data
    if (info?.code === 'VALIDATION_FAILED' && info.errors) {
      errors.value = info.errors
      focusFirstInvalid(formEl.value)
    }
    else failed.value = true
  }
  finally {
    sending.value = false
  }
}
</script>

<template>
  <main v-if="me" class="mx-auto w-[min(760px,100%-32px)] pb-16">
    <PageHead title="個人資料" :crumbs="[{ label: '首頁', to: '/' }, { label: '個人資料' }]" />

    <div class="grid gap-5">
      <AppPanel v-reveal class="reveal" body="white">
        <div class="flex items-center gap-4">
          <span class="grid size-16 shrink-0 place-items-center rounded-full bg-primary text-[24px] font-bold text-white" aria-hidden="true">
            {{ me.name.slice(0, 1) }}
          </span>
          <div class="min-w-0">
            <p class="truncate text-lg font-bold">{{ me.name }}</p>
            <p class="text-[13px] text-muted-foreground">用 LINE 登入{{ me.role === 'admin' ? '・管理者' : '' }}</p>
          </div>
        </div>
      </AppPanel>

      <AppPanel v-reveal title="基本資料" class="reveal">
        <template v-if="!editing" #actions>
          <ActionButton kind="ghost" size="sm" class="w-[88px]" @click="startEdit">編輯</ActionButton>
        </template>

        <div v-if="!editing">
          <NoticeBox v-if="saved" class="mb-4">已經儲存。之後開的收據會用新的姓名，已經開的不會變。</NoticeBox>
          <dl class="grid gap-4 sm:grid-cols-2">
            <div>
              <dt class="text-[13px] font-bold text-muted-foreground">姓名</dt>
              <dd class="mt-0.5 text-lg font-bold">{{ me.name }}</dd>
            </div>
            <div>
              <dt class="text-[13px] font-bold text-muted-foreground">手機號碼</dt>
              <dd class="mt-0.5 text-[20px] font-bold tabular-nums">{{ phoneText }}</dd>
            </div>
          </dl>
        </div>

        <form v-else ref="formEl" class="grid gap-4" novalidate @submit.prevent="save">
          <div class="grid gap-4 sm:grid-cols-2">
            <FormField label="姓名" for="name" hint="之後開的收據會用新名字，已開的不會變。" :error="errors.name">
              <TextInput id="name" v-model="name" autocomplete="name" maxlength="50" :invalid="!!errors.name" />
            </FormField>
            <FormField label="手機號碼" for="phone" hint="只用來聯絡預約相關的事，不會公開。" :error="errors.phone">
              <TextInput id="phone" v-model="phone" inputmode="tel" autocomplete="tel" :invalid="!!errors.phone" />
            </FormField>
          </div>
          <NoticeBox v-if="failed" tone="error">儲存沒有成功，請稍後再試一次。</NoticeBox>
          <div class="flex justify-end gap-2.5">
            <ActionButton kind="ghost" @click="editing = false">取消</ActionButton>
            <ActionButton kind="primary" type="submit" :disabled="sending">{{ sending ? '儲存中…' : '儲存' }}</ActionButton>
          </div>
        </form>
      </AppPanel>

      <AppPanel v-reveal title="LINE 提醒" class="reveal">
        <div class="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p class="font-bold">{{ me.is_line_friend ? '已經加入官方帳號' : '還沒加入官方帳號' }}</p>
            <p class="text-[13.5px] text-muted-foreground">加入後，每天 21:00 會提醒你隔天的場次。</p>
          </div>
          <LineFriendButton v-if="!me.is_line_friend" class="w-[150px]" @opened="friendOpened = true" />
        </div>
      </AppPanel>

      <AppPanel v-reveal title="刪除帳號" class="reveal !border-[#F2B8B5]" body="white">
        <div class="grid gap-3.5">
          <p>刪除後會立刻登出所有裝置。<b>30 天內</b>再用 LINE 登入可以取消刪除；滿 30 天後姓名、電話會刪除，付款與退款收據依法保存 5 年。</p>
          <p class="text-muted-foreground">還有正在進行的預約，或退款還沒完成時不能刪除，要先處理完。</p>
          <NoticeBox v-if="openItems" tone="error" data-testid="deletion-blocked">
            <b>還不能刪除帳號，請先處理這些預約或退款：</b>
            <ul class="mt-1 list-disc pl-5">
              <li v-for="item in openItems" :key="item.booking_id">{{ openItemText(item) }}</li>
            </ul>
            <!-- 成立的預約在「我的預約」；待付款和退款都在「付／退款」 -->
            <div class="mt-1 flex flex-wrap gap-x-4">
              <NuxtLink v-if="openItems.some(i => i.state !== 'paid')" to="/my/payments" class="font-semibold text-primary underline">到「付／退款」處理</NuxtLink>
              <NuxtLink v-if="openItems.some(i => i.state === 'paid')" to="/my/bookings" class="font-semibold text-primary underline">到「我的預約」處理</NuxtLink>
            </div>
          </NoticeBox>
          <NoticeBox v-if="deleteFailed" tone="error">沒有成功，請稍後再試一次。</NoticeBox>
          <p v-if="me.role === 'admin'" class="text-[13.5px] text-muted-foreground">管理者帳號不能自己刪除，要先改成一般顧客。</p>
          <div class="flex justify-end">
            <ActionButton kind="danger" class="w-[140px]" :disabled="deleting || me.role === 'admin'" @click="startDelete">刪除帳號</ActionButton>
          </div>
        </div>
      </AppPanel>
      <ConfirmDialog v-model:open="confirmOpen" title="確定要刪除帳號嗎？" confirm-text="確認刪除" danger :busy="deleting" @confirm="confirmDelete">
        <p>確認後會立刻登出所有裝置。</p>
        <ul class="list-disc pl-5">
          <li>30 天內再用 LINE 登入可以取消刪除</li>
          <li>滿 30 天後刪除姓名、電話、LINE 資料</li>
          <li>付款與退款收據依法保存 5 年</li>
        </ul>
      </ConfirmDialog>
    </div>
  </main>
</template>
