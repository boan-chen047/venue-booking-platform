<script setup lang="ts">
// 管理後台的版面（設計稿 docs/設計稿/後台_*.html）：左邊深色選單、右邊內容。
// 平板以下選單改成頂端一排，可以左右滑。
import { BarChart3, CalendarDays, CreditCard, DatabaseBackup, History, Megaphone, RotateCcw, Settings2, Users } from '@lucide/vue'

const GROUPS = [
  { name: '每天', items: [{ to: '/admin', label: '預約總覽', icon: CalendarDays }] },
  { name: '設定', items: [{ to: '/admin/venues', label: '場地設定', icon: Settings2 }, { to: '/admin/announcements', label: '公告', icon: Megaphone }] },
  { name: '金流', items: [{ to: '/admin/payments', label: '付款記錄', icon: CreditCard }, { to: '/admin/refunds', label: '退款記錄', icon: RotateCcw }, { to: '/admin/reports', label: '報表', icon: BarChart3 }] },
  { name: '管理', items: [{ to: '/admin/users', label: '會員管理', icon: Users }, { to: '/admin/audit-logs', label: '操作紀錄', icon: History }, { to: '/admin/exports', label: '排程紀錄', icon: DatabaseBackup }] },
]

const route = useRoute()
const { me, logout } = useMe()

// 手機、平板的選單是橫的一排：目前這一頁的項目捲到看得見的地方（只捲選單，不動整頁）
const menu = useTemplateRef<HTMLElement>('menu')
function showCurrent() {
  const box = menu.value
  const item = box?.querySelector<HTMLElement>('[aria-current="page"]')
  if (!box || !item || box.scrollWidth <= box.clientWidth) return
  const [b, i] = [box.getBoundingClientRect(), item.getBoundingClientRect()]
  box.scrollLeft += i.left - b.left - (b.width - i.width) / 2
}
onMounted(showCurrent)
watch(() => route.path, showCurrent, { flush: 'post' })

async function onLogout() {
  await logout()
  await navigateTo('/')
}
</script>

<template>
  <div class="grid min-h-screen grid-rows-[auto_1fr] lg:grid-cols-[240px_1fr] lg:grid-rows-none">
    <!-- 平板以下選單在頂端一排：列高固定「選單自己的高度＋其餘給內容」（12/07 修）。
         以前沒指定列高，內容很短的頁面（付款記錄、退款記錄）多出來的高度會平分給選單列，深藍色被拉長一大塊 -->
    <!-- 樣式照 Stitch 設計稿 12/06：240px 深藍側欄、螢光綠站標、目前所在頁主色底；名字和「回顧客網站｜登出」放在側欄最下面 -->
    <aside ref="menu" class="flex gap-1.5 overflow-x-auto bg-navy p-2.5 text-navy-foreground lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:justify-between lg:overflow-y-auto lg:p-0">
      <div class="contents lg:block lg:p-6">
        <NuxtLink to="/admin" class="hidden items-center gap-2 border-b border-white/15 pb-4 no-underline lg:flex">
          <AppLogo tone="volt" />
          <span>
            <span class="block font-brand text-[17px] leading-6 font-bold text-navy-foreground">場地預約後台</span>
            <span class="block text-[13px] font-semibold text-volt">場館營運中心</span>
          </span>
        </NuxtLink>

        <nav class="flex gap-1.5 lg:mt-6 lg:grid lg:gap-0.5" aria-label="後台選單">
          <template v-for="g in GROUPS" :key="g.name">
            <p class="hidden px-2 pt-4 pb-1 text-[13px] font-semibold opacity-60 first:pt-0 lg:block">{{ g.name }}</p>
            <NuxtLink
              v-for="item in g.items"
              :key="item.to"
              :to="item.to"
              :aria-current="route.path === item.to ? 'page' : undefined"
              class="flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-3 no-underline opacity-85 transition-colors hover:bg-white/5 hover:opacity-100
                     aria-[current=page]:bg-primary aria-[current=page]:font-semibold aria-[current=page]:text-primary-foreground aria-[current=page]:opacity-100"
            >
              <component :is="item.icon" class="size-5 shrink-0" aria-hidden="true" />{{ item.label }}
            </NuxtLink>
          </template>

          <!-- 手機、平板：側欄變成頂端一排，回顧客網站和登出接在選單後面 -->
          <NuxtLink to="/" class="flex h-11 shrink-0 items-center whitespace-nowrap rounded-md px-3 no-underline opacity-85 hover:bg-white/5 lg:hidden">回顧客網站</NuxtLink>
          <button type="button" class="flex h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md px-3 opacity-85 hover:bg-white/5 lg:hidden" @click="onLogout">登出</button>
        </nav>
      </div>

      <div class="hidden border-t border-white/15 p-6 lg:grid lg:gap-2">
        <p class="flex items-center gap-2 font-semibold">
          <span class="grid size-8 shrink-0 place-items-center rounded-full bg-primary text-[13px] text-primary-foreground" aria-hidden="true">{{ me?.name.slice(0, 1) }}</span>
          <span class="truncate">{{ me?.name }}</span>
        </p>
        <p class="flex items-center gap-1 text-[13px] font-semibold opacity-80">
          <NuxtLink to="/" class="inline-flex min-h-11 items-center hover:underline">回顧客網站</NuxtLink>
          <span aria-hidden="true">｜</span>
          <button type="button" class="inline-flex min-h-11 cursor-pointer items-center hover:underline" @click="onLogout">登出</button>
        </p>
      </div>
    </aside>

    <main class="min-w-0 px-4 pb-10 lg:px-8 lg:pb-16">
      <slot />
    </main>
  </div>
</template>
