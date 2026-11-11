<script setup lang="ts">
// 頂端列：沒登入顯示「登入」；登入後換成顧客名字，點開才有我的預約、個人資料（沒登入的人用不到我的預約）。
const { me } = useMe()
const open = ref(false)
const route = useRoute()
watch(() => route.fullPath, () => { open.value = false })
</script>

<template>
  <header class="sticky top-0 z-10 border-b border-border bg-card/80 backdrop-blur-md">
    <div class="mx-auto flex h-[60px] w-[min(1200px,100%-32px)] items-center justify-between gap-4">
      <!-- 可點範圍至少 44px 高（手機觸控） -->
      <NuxtLink to="/" class="flex h-11 items-center gap-2.5 text-[19px] font-black text-foreground no-underline">
        <AppLogo />場地預約
      </NuxtLink>

      <ActionButton v-if="!me" kind="primary" size="sm" class="h-11 w-[88px] rounded-full bg-foreground hover:bg-foreground/90" to="/login">
        登入
      </ActionButton>

      <div v-else class="relative">
        <button
          type="button"
          class="flex h-11 items-center gap-2.5 rounded-full border border-border bg-card pr-1.5 pl-3.5 font-bold"
          :aria-expanded="open"
          @click="open = !open"
        >
          {{ me.name }}
          <span class="grid size-8 place-items-center rounded-full bg-gradient-to-br from-brand to-[#0A5EB8] text-sm font-black text-white">
            {{ me.name.slice(0, 1) }}
          </span>
        </button>
        <nav v-if="open" class="absolute right-0 top-[calc(100%+8px)] grid w-44 gap-1 rounded-md border border-border bg-card p-1.5 shadow-panel">
          <NuxtLink to="/my/bookings" class="rounded-sm px-3 py-2.5 font-bold hover:bg-accent">我的預約</NuxtLink>
          <NuxtLink to="/my/profile" class="rounded-sm px-3 py-2.5 font-bold hover:bg-accent">個人資料</NuxtLink>
        </nav>
      </div>
    </div>
  </header>
</template>
