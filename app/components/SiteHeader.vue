<script setup lang="ts">
// 頂端列，依登入狀態顯示三種樣子：
//   訪客 → 「登入」
//   LINE 登入了但還沒完成第一次登入 → 「完成註冊」
//   已註冊 → 顧客名字，點開有我的預約、個人資料、登出；管理者多一個「管理後台」
import { WELCOME_PATH } from '#shared/utils/paths'

const { auth, me, login, logout } = useMe()
const open = ref(false)
const route = useRoute()
watch(() => route.fullPath, () => { open.value = false })

async function onLogout() {
  open.value = false
  await logout()
  await navigateTo('/')
}
</script>

<template>
  <header class="sticky top-0 z-10 print:hidden border-b border-border bg-card/80 backdrop-blur-md">
    <div class="mx-auto flex h-[60px] w-[min(1200px,100%-32px)] items-center justify-between gap-4">
      <!-- 可點範圍至少 44px 高（手機觸控） -->
      <NuxtLink to="/" class="flex h-11 items-center gap-2.5 text-[19px] font-brand font-black text-foreground no-underline">
        <AppLogo />場地預約
      </NuxtLink>

      <div v-if="me" class="relative">
        <button
          type="button"
          class="flex h-11 cursor-pointer items-center gap-2.5 rounded-full border border-border bg-card pr-1.5 pl-3.5 font-bold"
          :aria-expanded="open"
          aria-haspopup="menu"
          @click="open = !open"
        >
          {{ me.name }}
          <span class="grid size-8 place-items-center rounded-full bg-gradient-to-br from-brand to-[#0A5EB8] text-sm font-black text-white" aria-hidden="true">
            {{ me.name.slice(0, 1) }}
          </span>
        </button>
        <nav v-if="open" class="absolute right-0 top-[calc(100%+8px)] grid w-44 gap-1 rounded-md border border-border bg-card p-1.5 shadow-panel" aria-label="會員選單">
          <NuxtLink to="/my/bookings" class="flex min-h-11 items-center rounded-sm px-3 font-bold hover:bg-accent">我的預約</NuxtLink>
          <NuxtLink to="/my/profile" class="flex min-h-11 items-center rounded-sm px-3 font-bold hover:bg-accent">個人資料</NuxtLink>
          <NuxtLink v-if="me.role === 'admin'" to="/admin" class="flex min-h-11 items-center rounded-sm border-t border-border px-3 font-bold hover:bg-accent">管理後台</NuxtLink>
          <button type="button" class="flex min-h-11 cursor-pointer items-center rounded-sm border-t border-border px-3 text-left font-bold hover:bg-accent" @click="onLogout">登出</button>
        </nav>
      </div>

      <!-- 還沒完成第一次登入：放一個回去的入口；已經在那一頁就不用放（頁面裡有同名的按鈕，會搞混） -->
      <span v-else-if="auth.state === 'onboarding' && route.path === WELCOME_PATH" />
      <ActionButton
        v-else-if="auth.state === 'onboarding'"
        kind="primary"
        size="sm"
        class="h-11 w-[104px] rounded-full bg-foreground hover:bg-foreground/90"
        :to="WELCOME_PATH"
      >
        完成註冊
      </ActionButton>

      <ActionButton v-else kind="primary" size="sm" class="h-11 w-[88px] rounded-full bg-foreground hover:bg-foreground/90" @click="login()">
        登入
      </ActionButton>
    </div>
  </header>
</template>
