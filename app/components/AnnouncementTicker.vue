<script setup lang="ts">
// 公告跑馬燈（04 第六章（二））：一行、從右往左慢慢捲、循環。
// 會一直動的內容要能讓人停下來（WCAG 2.2.2）：右邊有暫停／播放鈕，手機也能按；滑鼠移上去也會暫停。
// 開了「減少動態」的人不捲動，改成每 5 秒換一則（暫停時也不換）。後台公告頁的預覽也用這個元件。
import type { Announcement } from '#shared/types/venue'
import { useIntervalFn, usePreferredReducedMotion } from '@vueuse/core'
import { CirclePause, CirclePlay } from '@lucide/vue'

const props = defineProps<{ items: Announcement[] }>()

const reduce = usePreferredReducedMotion()
const paused = ref(false)
const index = ref(0)
useIntervalFn(() => {
  if (!paused.value && reduce.value === 'reduce' && props.items.length > 1) index.value = (index.value + 1) % props.items.length
}, 5000)
// 首頁會重讀公告（到期的拿掉）：則數變少時，正在顯示的位置可能已經沒有公告了，回到第一則，不然會一片空白
watch(() => props.items.length, (n) => { if (index.value >= n) index.value = 0 })
</script>

<template>
  <!-- 樣式照 Stitch 設計稿 12/06：深藍底、螢光綠「場館快訊」小標 -->
  <div v-if="items.length" class="ticker overflow-clip border-b border-border bg-navy text-navy-foreground" :class="{ paused }" role="region" aria-label="公告">
    <div class="mx-auto flex h-11 w-[min(1280px,100%-32px)] items-center gap-4 md:w-[min(1280px,100%-48px)]">
      <span class="flex-none rounded-sm bg-volt px-2.5 py-0.5 text-[13px] font-semibold text-volt-foreground">場館快訊</span>
      <!-- min-w-0：不設的話跑馬燈的長文字會把這一欄撐寬，右邊的暫停鈕被擠出畫面 -->
      <div class="lane min-w-0 flex-1 overflow-clip">
        <p v-if="reduce === 'reduce'" class="truncate">{{ items[index]?.text }}</p>
        <div v-else class="track">
          <span v-for="a in items" :key="a.id">{{ a.text }}</span>
        </div>
      </div>
      <button
        type="button"
        class="-mr-2.5 grid size-11 flex-none cursor-pointer place-items-center rounded-full opacity-80 hover:opacity-100 focus-visible:outline-3 focus-visible:outline-ring"
        :aria-label="paused ? '繼續播放公告' : '暫停公告'"
        @click="paused = !paused"
      >
        <component :is="paused ? CirclePlay : CirclePause" class="size-[22px]" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.lane { mask-image: linear-gradient(90deg, transparent, #000 4%, #000 92%, transparent); }
.track { display: inline-flex; gap: 56px; white-space: nowrap; padding-left: 100%; animation: run 28s linear infinite; }
.ticker.paused .track, .lane:hover .track { animation-play-state: paused; }
.track span::before {
  content: ""; display: inline-block; width: 6px; height: 6px; border-radius: 50%;
  background: var(--color-volt); margin-right: 10px; vertical-align: middle;
}
@keyframes run { to { transform: translateX(-100%); } }
</style>
