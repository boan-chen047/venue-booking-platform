<script setup lang="ts">
// 頂端列（樣式照 Stitch 設計稿 12/06），依登入狀態顯示三種樣子：
//   訪客 → 「登入」
//   LINE 登入了但還沒完成第一次登入 → 「完成註冊」
//   已註冊 → 我的預約、付／退款（12/06 加）、個人資料、登出直接排在頂端列（管理者多一個「管理後台」），旁邊是頭像和名字。
//     11/30 使用者要求不用下拉選單：電腦版跟名字排同一排；手機一排放不下，移到第二排，一樣不用展開
//   設計稿多畫了一個「找場地」：功能照原本的選單（左上角站名就回首頁），沒有加
import { WELCOME_PATH } from '#shared/utils/paths'

const { auth, me, login, logout } = useMe()
const route = useRoute()

async function onLogout() {
  await logout()
  await navigateTo('/')
}

const isActive = (path: string) => route.path === path || route.path.startsWith(`${path}/`)
// 頂端列的連結：固定高度 44px、至少 44px 寬（手機觸控），不換行；目前所在的那一頁用主色字。
// 手機字小一號、左右留白少一點：管理者有 5 個（我的預約、付／退款、個人資料、管理後台、登出），375px 寬的手機才排得下一排
const NAV = 'flex h-11 min-w-11 shrink-0 items-center justify-center rounded-md px-1 text-[14px] font-semibold whitespace-nowrap no-underline transition-colors md:px-3 md:text-[15px]'
// 字色二選一、不同時放：兩個字色 class 同時在，誰生效看 CSS 的先後，不看這裡的順序
const navClass = (path: string) => [NAV, isActive(path) ? 'text-primary' : 'text-muted-foreground hover:text-foreground']
</script>

<template>
  <header class="sticky top-0 z-10 border-b border-border bg-card print:hidden">
    <div class="mx-auto flex min-h-16 w-[min(1280px,100%-32px)] flex-wrap items-center justify-between gap-x-4 md:w-[min(1280px,100%-48px)]">
      <!-- 可點範圍至少 44px 高（手機觸控） -->
      <NuxtLink to="/" class="flex h-16 items-center gap-2 font-brand text-[20px] font-bold text-foreground no-underline">
        <AppLogo />場地預約
      </NuxtLink>

      <template v-if="me">
        <!-- 手機：名字留在第一排右邊，按鈕排到第二排（order-last、整排寬）；電腦版：按鈕在名字左邊，同一排 -->
        <nav
          class="order-last flex w-full justify-between gap-1 pb-2 md:order-none md:ml-auto md:w-auto md:justify-start md:gap-2 md:pb-0"
          aria-label="會員選單"
        >
          <NuxtLink to="/my/bookings" :class="navClass('/my/bookings')">我的預約</NuxtLink>
          <NuxtLink to="/my/payments" :class="navClass('/my/payments')">付／退款</NuxtLink>
          <NuxtLink to="/my/profile" :class="navClass('/my/profile')">個人資料</NuxtLink>
          <NuxtLink v-if="me.role === 'admin'" to="/admin" :class="navClass('/admin')">管理後台</NuxtLink>
          <button type="button" :class="[NAV, 'cursor-pointer text-muted-foreground hover:text-foreground']" @click="onLogout">登出</button>
        </nav>
        <span class="flex h-11 items-center gap-2 font-semibold md:border-l md:border-border md:pl-4" :aria-label="`已登入：${me.name}`">
          <span class="grid size-8 place-items-center rounded-full bg-primary text-[13px] font-semibold text-primary-foreground" aria-hidden="true">
            {{ me.name.slice(0, 1) }}
          </span>
          <span class="max-w-[140px] truncate">{{ me.name }}</span>
        </span>
      </template>

      <!-- 還沒完成第一次登入：放一個回去的入口；已經在那一頁就不用放（頁面裡有同名的按鈕，會搞混） -->
      <span v-else-if="auth.state === 'onboarding' && route.path === WELCOME_PATH" />
      <ActionButton
        v-else-if="auth.state === 'onboarding'"
        kind="primary"
        size="sm"
        class="w-[104px]"
        :to="WELCOME_PATH"
      >
        完成註冊
      </ActionButton>

      <ActionButton v-else kind="primary" size="sm" class="w-[88px]" @click="login()">
        登入
      </ActionButton>
    </div>
  </header>
</template>
