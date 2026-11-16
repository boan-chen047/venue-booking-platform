<script setup lang="ts">
// 管理後台的版面（設計稿 docs/設計稿/後台_*.html）：左邊深色選單、右邊內容。
// 平板以下選單改成頂端一排，可以左右滑。
import { BarChart3, CalendarDays, CreditCard, History, Megaphone, RotateCcw, Settings2, Users } from '@lucide/vue'

const GROUPS = [
  { name: '每天', items: [{ to: '/admin', label: '預約總覽', icon: CalendarDays }] },
  { name: '設定', items: [{ to: '/admin/venues', label: '場地設定', icon: Settings2 }, { to: '/admin/announcements', label: '公告', icon: Megaphone }] },
  { name: '金流', items: [{ to: '/admin/payments', label: '付款記錄', icon: CreditCard }, { to: '/admin/refunds', label: '退款記錄', icon: RotateCcw }, { to: '/admin/reports', label: '報表', icon: BarChart3 }] },
  { name: '管理', items: [{ to: '/admin/users', label: '會員管理', icon: Users }, { to: '/admin/audit-logs', label: '操作紀錄', icon: History }] },
]

const route = useRoute()
const { me, logout } = useMe()

async function onLogout() {
  await logout()
  await navigateTo('/')
}
</script>

<template>
  <div class="grid min-h-screen lg:grid-cols-[240px_1fr]">
    <aside class="flex gap-1.5 overflow-x-auto bg-[#1C2B40] p-2.5 text-[#C9D6E8] lg:sticky lg:top-0 lg:block lg:h-screen lg:overflow-y-auto lg:px-3.5 lg:py-[18px]">
      <NuxtLink to="/admin" class="hidden h-11 items-center gap-2.5 px-2 text-[18px] font-black text-white lg:flex"><AppLogo />場地預約後台</NuxtLink>

      <nav class="flex gap-1.5 lg:mt-3 lg:grid lg:gap-0.5" aria-label="後台選單">
        <template v-for="g in GROUPS" :key="g.name">
          <p class="hidden px-3 pt-3.5 pb-1.5 text-[12.5px] text-[#93A5BE] lg:block">{{ g.name }}</p>
          <NuxtLink
            v-for="item in g.items"
            :key="item.to"
            :to="item.to"
            :aria-current="route.path === item.to ? 'page' : undefined"
            class="flex h-11 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-[10px] px-3 font-medium hover:bg-white/5 hover:text-white
                   aria-[current=page]:bg-[#1877E0] aria-[current=page]:font-bold aria-[current=page]:text-white"
          >
            <component :is="item.icon" class="size-[18px] shrink-0 opacity-90" aria-hidden="true" />{{ item.label }}
          </NuxtLink>
        </template>

        <p class="hidden px-3 pt-3.5 pb-1.5 text-[12.5px] text-[#93A5BE] lg:block">{{ me?.name }}</p>
        <NuxtLink to="/" class="flex h-11 shrink-0 items-center whitespace-nowrap rounded-[10px] px-3 font-medium hover:bg-white/5 hover:text-white">回顧客網站</NuxtLink>
        <button type="button" class="flex h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-[10px] px-3 text-left font-medium hover:bg-white/5 hover:text-white" @click="onLogout">登出</button>
      </nav>
    </aside>

    <main class="min-w-0 px-4 pb-10 lg:px-8 lg:pb-16">
      <slot />
    </main>
  </div>
</template>
