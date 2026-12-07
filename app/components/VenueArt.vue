<script setup lang="ts">
// 場地照片：固定 2:1、object-cover，圖片還沒載入時位置先留好（04 第六章（四））。
// 還沒上傳照片時，依場地類型畫球場線當佔位圖。類型是後台設定的文字，認不得的就畫一般的地板格線。
// fill：填滿外層（場地詳細頁的大照片），不固定 2:1、不顯示「場地照片」小標
const props = defineProps<{ photoUrl?: string | null, type: string, alt?: string, dim?: boolean, fill?: boolean }>()

// 照片讀不到（檔案壞了、被刪了、網路出錯）就改畫球場線，不顯示破圖（12/03 檢查 R2-10）；照片網址換了再試一次
const failed = ref(false)
watch(() => props.photoUrl, () => { failed.value = false })
const img = ref<HTMLImageElement>()
onMounted(() => { if (isBrokenImage(img.value)) failed.value = true })

type Art = 'badminton' | 'tt' | 'basket' | 'room'
const art = computed<Art>(() => {
  if (props.type.includes('羽球')) return 'badminton'
  if (props.type.includes('桌球')) return 'tt'
  if (props.type.includes('籃球')) return 'basket'
  return 'room'
})
const BG: Record<Art, string> = {
  // 12/06 改版：配合 Stitch 設計稿的深藍、主色藍、磚紅
  badminton: 'from-[#003CC1] to-[#1652F0]',
  tt: 'from-[#0B1633] to-[#003CC1]',
  basket: 'from-[#8F2600] to-[#C4541E]',
  room: 'from-[#2E303A] to-[#5A5D70]',
}
</script>

<template>
  <div class="overflow-hidden" :class="[fill ? 'absolute inset-0' : 'relative aspect-[2/1]', dim && 'saturate-[.25] brightness-95']">
    <img v-if="photoUrl && !failed" ref="img" :src="photoUrl" :alt="alt ?? ''" class="absolute inset-0 size-full object-cover" loading="lazy" @error="failed = true">
    <div v-else class="absolute inset-0 bg-gradient-to-br" :class="BG[art]">
      <svg viewBox="0 0 400 200" preserveAspectRatio="xMidYMid slice" class="absolute inset-0 size-full" aria-hidden="true">
        <rect width="400" height="200" fill="url(#venue-art-floor)" />
        <defs>
          <linearGradient id="venue-art-floor" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#fff" stop-opacity=".10" /><stop offset="1" stop-color="#fff" stop-opacity="0" />
          </linearGradient>
        </defs>
        <g fill="none" stroke="rgb(255 255 255 / .85)" stroke-width="2">
          <template v-if="art === 'badminton'">
            <rect x="40" y="30" width="320" height="140" />
            <path d="M40 42H360M40 158H360M200 30V170M152 30V170M248 30V170M56 30V170M344 30V170M56 100H152M248 100H344" />
          </template>
          <template v-else-if="art === 'tt'">
            <rect x="80" y="45" width="240" height="110" rx="3" />
            <line x1="200" y1="38" x2="200" y2="162" stroke-width="4" />
            <line x1="80" y1="100" x2="320" y2="100" stroke-dasharray="6 6" />
          </template>
          <template v-else-if="art === 'basket'">
            <rect x="30" y="20" width="340" height="160" /><rect x="30" y="68" width="80" height="64" />
            <circle cx="110" cy="100" r="32" /><path d="M30 34 H70 A 96 96 0 0 1 70 166 H30" />
            <line x1="200" y1="20" x2="200" y2="180" /><circle cx="200" cy="100" r="30" />
          </template>
          <template v-else>
            <path d="M0 50H400M0 100H400M0 150H400M80 0V200M160 0V200M240 0V200M320 0V200" stroke-opacity=".6" />
            <circle cx="200" cy="100" r="40" />
          </template>
        </g>
      </svg>
      <span v-if="!fill" class="absolute bottom-2.5 left-3 rounded-[6px] bg-black/20 px-2 text-[11px] text-white/90">場地照片</span>
    </div>
  </div>
</template>
