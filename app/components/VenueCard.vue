<script setup lang="ts">
// 場地卡片（04 第六章（三）、02 首頁場地卡片）：頁面只要把場地資料一筆筆丟進來。
// 依狀態決定要不要顯示剩餘時間、放哪個按鈕：
//   空閒 → 「預約」；你的保留 → 剩餘時間＋「繼續付款」；保留中 → 剩餘時間；已預約、暫停開放 → 沒有按鈕、照片變灰
import type { VenueCardData } from '#shared/types/venue'
import type { Slot } from '#shared/utils/slot'

const props = defineProps<{ venue: VenueCardData, slot: Slot }>()

// 倒數到 0 先在畫面上變回空閒，不用等下一次查詢（3 秒內查詢結果也會是空閒）
const expired = ref(false)
watch(() => props.venue.hold_expires_at, () => { expired.value = false })
const status = computed(() => (expired.value ? 'free' : props.venue.status))

// 「預約」帶著首頁選的時段進場地詳細頁；「繼續付款」回到確認預約頁（頁面之後做）
const bookTo = computed(() => ({
  path: `/venues/${props.venue.id}`,
  query: { date: props.slot.date, hour: props.slot.hour, hours: props.slot.hours },
}))
</script>

<template>
  <article v-reveal class="reveal flex flex-col overflow-hidden rounded-lg border border-border bg-card shadow-panel">
    <VenueArt :photo-url="venue.photo_url" :type="venue.type" :alt="venue.name" :dim="status === 'booked' || status === 'closed'" />
    <div class="grid flex-1 gap-1.5 bg-soft px-[18px] pt-4 pb-[18px]">
      <div class="grid grid-cols-[1fr_auto] gap-3">
        <div>
          <p class="text-sm text-muted-foreground">{{ venue.type }}</p>
          <h3 class="text-xl leading-snug font-black">{{ venue.name }}</h3>
        </div>
        <StatusChip :status="status" />
      </div>
      <HoldCountdown
        v-if="(status === 'held' || status === 'mine') && venue.hold_expires_at"
        :expires-at="venue.hold_expires_at"
        :tone="status"
        @expired="expired = true"
      />
      <div class="mt-auto flex items-end justify-between pt-2.5">
        <PriceTag :amount="venue.price_per_hour" />
        <ActionButton v-if="status === 'free'" kind="book" :to="bookTo">預約</ActionButton>
        <ActionButton v-else-if="status === 'mine'" kind="primary" to="/my/bookings">繼續付款</ActionButton>
      </div>
    </div>
  </article>
</template>
