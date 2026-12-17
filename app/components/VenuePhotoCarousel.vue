<script setup lang="ts">
// 場地詳細頁大照片的幻燈片（12/01 需求方決定，用 shadcn-vue 的 Carousel，底下是 embla-carousel）：
// 每 4 秒自動換下一張，最後一張接回第一張；左右箭頭、下面的小圓點顯示第幾張。
// 一直自動播放，不做停止（12/01 需求方決定）：按箭頭、圓點、方向鍵、左右滑只是換張，換完從頭計時 4 秒；手指按著時暫停，放開繼續。
// 點一下照片，跳出那一張的大圖給客人看（按 ✕、點旁邊或按 Esc 關掉）；大圖開著時後面的幻燈片先暫停，關掉再繼續。
// 只有 0～1 張照片時不輪播，照原本顯示一張（沒照片時是球場線的預設圖）；一張照片也可以點開看大圖。
// 系統設定「減少動態效果」的人不自動播放，只能自己換（頁面開著時改設定也跟著變）。
import type { UnwrapRefCarouselApi } from '@/components/ui/carousel/interface'
import Autoplay from 'embla-carousel-autoplay'
import { ChevronLeft, ChevronRight, Maximize2, X } from '@lucide/vue'
import { DialogClose, DialogContent, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { Carousel, CarouselContent, CarouselItem } from '@/components/ui/carousel'

const props = defineProps<{ photoUrls: string[], type: string, name: string }>()

/** 讀不到的照片（記網址：換了新照片網址就會再試）。幻燈片上改畫球場線、大圖改顯示文字，不顯示破圖（12/03 檢查 R2-10） */
const broken = ref(new Set<string>())

const AUTOPLAY_MS = 4000
// 外掛設 playOnInit: false，播不播由這個元件決定（減少動態效果、大圖開著時不播）。
// stopOnInteraction: true：外掛只在手指按下時暫停、不管放開；放開後由下面的 pointerUp 決定要不要繼續
// （交給外掛的話，它放開就播，不看減少動態效果）
const autoplay = Autoplay({ delay: AUTOPLAY_MS, playOnInit: false, stopOnInteraction: true, stopOnFocusIn: false })
/** 系統設定「減少動態效果」：伺服器上不知道，到瀏覽器再讀；頁面開著時改設定也跟著變 */
const reduceMotion = ref(false)
// 給螢幕閱讀器的說明（伺服器產生的 HTML 一律寫會自動換，掛載後再照設定改，避免前後端畫面對不上）
const autoText = computed(() => !reduceMotion.value)

const api = ref<UnwrapRefCarouselApi>()
const current = ref(0)
/** 正在看大圖的是第幾張（null＝沒開） */
const zoomed = ref<number | null>(null)
/** 「放大看目前這張照片」按鈕：不在投影片裡，換張時不會跟著變成不能操作，鍵盤焦點留得住；大圖關掉後焦點回到這裡 */
const zoomButton = ref<HTMLButtonElement>()
/** 打開大圖的那個按鈕（關掉後焦點回去；不在了或在投影片裡就改回 zoomButton） */
let opener: HTMLElement | null = null

// 只有一張照片時沒有輪播（api 是空的），外掛沒初始化，不能叫它播或停
function playIfAllowed() {
  if (api.value && !reduceMotion.value && zoomed.value === null) autoplay.play()
}
function stopIfRunning() {
  if (api.value) autoplay.stop()
}

// 讀系統設定、監聽變更（Carousel 是子元件，會比這裡的 onMounted 先初始化，所以 onInit 裡也先讀一次）
let motionQuery: MediaQueryList | null = null
function readMotion() {
  motionQuery ??= window.matchMedia('(prefers-reduced-motion: reduce)')
  reduceMotion.value = motionQuery.matches
}
function onMotionChange() {
  readMotion()
  if (reduceMotion.value) stopIfRunning()
  else playIfAllowed()
}
onMounted(() => {
  readMotion()
  motionQuery?.addEventListener('change', onMotionChange)
  document.addEventListener('visibilitychange', onVisible)
})
onBeforeUnmount(() => {
  motionQuery?.removeEventListener('change', onMotionChange)
  document.removeEventListener('visibilitychange', onVisible)
})
// 切到別的分頁再回來：外掛會照它自己記的「離開前在播」恢復播放，不看這裡的條件（例如在背景時開了減少動態效果）。
// 外掛的監聽比這裡早掛，回來時它先恢復、這裡再判斷一次
function onVisible() {
  if (document.visibilityState !== 'visible') return
  readMotion()
  if (reduceMotion.value || zoomed.value !== null) stopIfRunning()
}

function onInit(a: UnwrapRefCarouselApi) {
  if (!a) return
  api.value = a
  readMotion()
  current.value = a.selectedScrollSnap()
  a.on('select', () => { current.value = a.selectedScrollSnap() })
  // 手指放開：繼續播（外掛在按下時暫停了）；滑動換張也一樣，從頭計時
  a.on('pointerUp', playIfAllowed)
  // 旋轉手機、視窗寬度改變時 embla 會重新初始化外掛（外掛會停），這裡再開回來
  a.on('reInit', () => {
    current.value = a.selectedScrollSnap()
    playIfAllowed()
  })
  playIfAllowed()
}

// 按箭頭或圓點：換張，計時從頭算（不然可能剛換完馬上又被自動換掉）；沒在播就不動
function go(move: (a: NonNullable<UnwrapRefCarouselApi>) => void) {
  if (!api.value) return
  move(api.value)
  autoplay.reset()
}
// 方向鍵換張由 Carousel 元件處理（有按組合鍵的不換），這裡只負責重新計時
function onKeydown(e: KeyboardEvent) {
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && api.value) autoplay.reset()
}

// 大圖：開著時暫停，關掉再繼續
function zoom(i: number, e: Event) {
  opener = e.currentTarget as HTMLElement
  zoomed.value = i
  stopIfRunning()
}
function onZoomChange(open: boolean) {
  if (open) return
  zoomed.value = null
  playIfAllowed()
}
// 關掉大圖後焦點放回去：自己決定（Safari 點按鈕時不一定會把焦點移到按鈕上，交給對話框還原可能回到別的地方）。
// 投影片上的照片會隨換張變成不能操作，焦點改放在「放大看目前這張照片」按鈕
function onCloseAutoFocus(e: Event) {
  e.preventDefault()
  const back = opener && opener.isConnected && !opener.closest('[data-slot="carousel-item"]') ? opener : zoomButton.value
  back?.focus({ preventScroll: true })
  opener = null
}

const control = 'z-[2] flex cursor-pointer items-center justify-center rounded-full bg-black/45 text-white backdrop-blur hover:bg-black/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white'
</script>

<template>
  <!-- 一張以下：不輪播；有一張照片的話也能點開看大圖 -->
  <template v-if="props.photoUrls.length <= 1">
    <VenueArt :photo-url="props.photoUrls[0]" :type="props.type" :alt="props.name" fill />
    <button
      v-if="props.photoUrls.length === 1"
      type="button"
      class="absolute inset-0 size-full cursor-zoom-in focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"
      :aria-label="`放大看${props.name}的照片`"
      @click="zoom(0, $event)"
    />
  </template>
  <Carousel
    v-else
    class="absolute inset-0 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white [&>[data-slot=carousel-content]]:h-full"
    :opts="{ loop: true }"
    :plugins="[autoplay]"
    aria-label="場地照片"
    @init-api="onInit"
    @keydown="onKeydown"
  >
    <p class="sr-only">
      共 {{ props.photoUrls.length }} 張照片{{ autoText ? '，每 4 秒自動換下一張' : '' }}；用左右箭頭、圓點或方向鍵換照片，「放大看目前這張照片」可以看大圖。
    </p>
    <CarouselContent class="ml-0 h-full">
      <!-- 投影片上的照片給滑鼠和手指點，不在 Tab 順序裡（tabindex -1），鍵盤用下面的「放大看目前這張照片」，不然換張時焦點會不見。
           沒在畫面上的照片不讓螢幕閱讀器讀到（aria-hidden），也不能點（inert）。拖動照片換張時 embla 會擋掉放開時的點擊，所以滑動不會誤開大圖 -->
      <CarouselItem
        v-for="(url, i) in props.photoUrls"
        :key="url"
        class="relative h-full pl-0"
        :aria-label="`第 ${i + 1} 張，共 ${props.photoUrls.length} 張`"
        :aria-hidden="i === current ? undefined : 'true'"
        :inert="i !== current"
      >
        <button type="button" tabindex="-1" class="absolute inset-0 size-full cursor-zoom-in" @click="zoom(i, $event)">
          <VenueArt v-if="broken.has(url)" :type="props.type" fill />
          <img
            v-else
            :ref="(el) => { if (isBrokenImage(el)) broken.add(url) }"
            :src="url"
            :alt="`${props.name}照片 ${i + 1}`"
            class="absolute inset-0 size-full object-cover"
            :loading="i === 0 ? 'eager' : 'lazy'"
            @error="broken.add(url)"
          >
        </button>
      </CarouselItem>
    </CarouselContent>

    <!-- 鍵盤用：平常看不到，Tab 移到它時出現在左上角 -->
    <button
      ref="zoomButton"
      type="button"
      :class="control"
      class="sr-only gap-1.5 focus-visible:not-sr-only focus-visible:absolute focus-visible:top-3 focus-visible:left-3 focus-visible:h-11 focus-visible:px-4 focus-visible:font-bold"
      @click="zoom(current, $event)"
    >
      <Maximize2 class="size-5" />放大看目前這張照片
    </button>

    <!-- 箭頭和圓點要在標題那一層（z-[1]）上面才按得到 -->
    <button type="button" :class="control" class="absolute top-1/2 left-3 size-11 -translate-y-1/2" aria-label="上一張照片" @click="go(a => a.scrollPrev())">
      <ChevronLeft class="size-6" />
    </button>
    <button type="button" :class="control" class="absolute top-1/2 right-3 size-11 -translate-y-1/2" aria-label="下一張照片" @click="go(a => a.scrollNext())">
      <ChevronRight class="size-6" />
    </button>
    <!-- 圓點在照片下方：手機放正中間、在標題下面的留白裡（場地詳細頁手機版標題下面留 52px）；電腦放右下角，跟內容右緣對齊。
         圓點看起來 10px，可以按的範圍是 44px（觸控目標最小尺寸，04 第六章） -->
    <div
      class="absolute bottom-1 left-1/2 z-[2] flex -translate-x-1/2 rounded-full bg-black/50 backdrop-blur md:bottom-[24px] md:left-auto md:right-[max(16px,calc((100%-1200px)/2))] md:translate-x-0"
    >
      <button
        v-for="(url, i) in props.photoUrls"
        :key="url"
        type="button"
        class="group flex size-11 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"
        :aria-label="`看第 ${i + 1} 張照片`"
        :aria-current="i === current ? 'true' : undefined"
        @click="go(a => a.scrollTo(i))"
      >
        <span class="size-2.5 rounded-full ring-1 ring-black/30 transition-colors" :class="i === current ? 'bg-white' : 'bg-white/55 group-hover:bg-white/80'" />
      </button>
    </div>
  </Carousel>

  <!-- 大圖：整張照片（不裁切）放在暗色背景上；按 ✕、點旁邊的暗處或按 Esc 關掉 -->
  <DialogRoot :open="zoomed !== null" @update:open="onZoomChange">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-black/85" />
      <!-- 佔滿整個畫面，照片置中；點照片以外的暗處就關掉 -->
      <DialogContent
        class="fixed inset-x-0 top-0 z-50 flex h-dvh items-center justify-center overscroll-contain p-3 outline-none md:p-10"
        :aria-describedby="undefined"
        @click.self="onZoomChange(false)"
        @close-auto-focus="onCloseAutoFocus"
      >
        <DialogTitle class="sr-only">{{ props.name }}照片 {{ (zoomed ?? 0) + 1 }}</DialogTitle>
        <p v-if="zoomed !== null && broken.has(props.photoUrls[zoomed]!)" class="text-[16px] text-white">這張照片讀不到</p>
        <img
          v-else-if="zoomed !== null"
          :src="props.photoUrls[zoomed]"
          :alt="`${props.name}照片 ${zoomed + 1}`"
          class="max-h-full max-w-[min(1200px,100%)] rounded-md object-contain"
          @error="broken.add(props.photoUrls[zoomed]!)"
        >
        <DialogClose
          class="absolute top-[max(12px,env(safe-area-inset-top))] right-[max(12px,env(safe-area-inset-right))] flex size-11 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/25 backdrop-blur hover:bg-black/75 focus-visible:outline-2 focus-visible:outline-white"
          aria-label="關閉大圖"
        >
          <X class="size-6" />
        </DialogClose>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
