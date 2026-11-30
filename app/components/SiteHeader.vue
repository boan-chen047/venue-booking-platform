<script setup lang="ts">
// 頂端列，依登入狀態顯示三種樣子：
//   訪客 → 「登入」
//   LINE 登入了但還沒完成第一次登入 → 「完成註冊」
//   已註冊 → 我的預約、個人資料、登出直接排在頂端列（管理者多一個「管理後台」），旁邊是名字。
//     11/30 使用者要求不用下拉選單：電腦版跟名字排同一排；手機一排放不下，移到第二排，一樣不用展開
import { WELCOME_PATH } from '#shared/utils/paths'

const { auth, me, login, logout } = useMe()
const route = useRoute()

async function onLogout() {
  await logout()
  await navigateTo('/')
}

const isActive = (path: string) => route.path === path || route.path.startsWith(`${path}/`)
// 頂端列的按鈕：固定高度 44px（手機觸控），不換行；目前所在的那一頁加底色
// 手機左右留白小一點：管理者四個按鈕在 375px 寬的手機要放得下一排
const NAV = 'flex h-11 shrink-0 items-center rounded-full px-2.5 font-bold whitespace-nowrap no-underline hover:bg-accent md:px-3.5'
// 目前所在頁用深藍字（#0A5EB8，跟名字旁圓點的深色同一個），淺藍底上對比約 5.6:1，超過 WCAG AA 的 4.5:1。
// 字色二選一、不同時放：兩個字色 class 同時在，誰生效看 CSS 的先後，不看這裡的順序
const navClass = (path: string) => [NAV, isActive(path) ? 'bg-accent text-[#0A5EB8]' : 'text-foreground']
</script>

<template>
  <header class="sticky top-0 z-10 print:hidden border-b border-border bg-card/80 backdrop-blur-md">
    <div class="mx-auto flex min-h-[60px] w-[min(1200px,100%-32px)] flex-wrap items-center justify-between gap-x-4">
      <!-- 可點範圍至少 44px 高（手機觸控） -->
      <NuxtLink to="/" class="flex h-[60px] items-center gap-2.5 text-[19px] font-brand font-black text-foreground no-underline">
        <AppLogo />場地預約
      </NuxtLink>

      <template v-if="me">
        <!-- 手機：名字留在第一排右邊，按鈕排到第二排（order-last、整排寬）；電腦版：按鈕在名字左邊，同一排 -->
        <nav
          class="order-last flex w-full justify-between gap-1 pb-2 md:order-none md:ml-auto md:w-auto md:justify-start md:pb-0"
          aria-label="會員選單"
        >
          <NuxtLink to="/my/bookings" :class="navClass('/my/bookings')">我的預約</NuxtLink>
          <NuxtLink to="/my/profile" :class="navClass('/my/profile')">個人資料</NuxtLink>
          <NuxtLink v-if="me.role === 'admin'" to="/admin" :class="navClass('/admin')">管理後台</NuxtLink>
          <button type="button" :class="[NAV, 'cursor-pointer text-foreground']" @click="onLogout">登出</button>
        </nav>
        <span class="flex h-11 items-center gap-2.5 rounded-full border border-border bg-card pr-1.5 pl-3.5 font-bold" :aria-label="`已登入：${me.name}`">
          <span class="max-w-[140px] truncate">{{ me.name }}</span>
          <span class="grid size-8 place-items-center rounded-full bg-gradient-to-br from-brand to-[#0A5EB8] text-sm font-black text-white" aria-hidden="true">
            {{ me.name.slice(0, 1) }}
          </span>
        </span>
      </template>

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

