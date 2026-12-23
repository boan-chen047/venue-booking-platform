<script setup lang="ts">
// 場地卡片（04 第六章（三）、02 首頁場地卡片）：頁面只要把場地資料一筆筆丟進來。
// 樣式照 Stitch 設計稿 12/06：照片左上角放狀態標籤，下面類型、人數、場地名，底部一條線隔開價格和按鈕；你的保留用主色粗框。
// 依狀態決定要不要顯示剩餘時間、放哪個按鈕（規則不變）：
//   空閒 → 「預約」；你的保留 → 剩餘時間＋「繼續付款」；保留中 → 剩餘時間；已預約、暫停開放、非開放時段 → 照片變灰
//   不能訂的都放「看其他時段」，直接進選時段頁（12/23 使用者要求）：卡片只看選的那 1 小時，沒有按鈕會以為整個場地都訂不到
import type { VenueCardData } from '#shared/types/venue'
import type { Slot } from '#shared/utils/slot'

// 屬性叫 timeSlot 不叫 slot：slot 是 Vue 以前的保留屬性名（現在的 <template #名稱>），容易搞混，ESLint 也會擋
const props = defineProps<{ venue: VenueCardData, timeSlot: Slot }>()

// 倒數到 0 先在畫面上變回空閒，不用等下一次查詢（3 秒內查詢結果也會是空閒）
const expired = ref(false)
watch(() => props.venue.hold_expires_at, () => { expired.value = false })
const status = computed(() => (expired.value ? 'free' : props.venue.status))
const dim = computed(() => status.value === 'booked' || status.value === 'closed' || status.value === 'outside')

// 「預約」帶著首頁選的時段進場地詳細頁；「繼續付款」到付／退款（12/07 起待付款不在我的預約），在那裡直接前往付款
const bookTo = computed(() => ({
  path: `/venues/${props.venue.id}`,
  query: { date: props.timeSlot.date, hour: props.timeSlot.hour, hours: props.timeSlot.hours },
}))
const othersTo = computed(() => ({ path: `/venues/${props.venue.id}/book`, query: { date: props.timeSlot.date } }))
</script>

<template>
  <article
    v-reveal
    class="reveal flex h-full flex-col overflow-hidden rounded-lg bg-card shadow-panel"
    :class="status === 'mine' ? 'border-2 border-primary' : 'border border-border'"
  >
    <div class="relative aspect-video bg-muted">
      <VenueArt :photo-url="venue.photo_url" :type="venue.type" :alt="venue.name" :dim="dim" fill />
      <StatusChip :status="status" class="absolute top-3 left-3" />
    </div>
    <div class="grid flex-1 content-start gap-1 p-6">
      <div class="flex items-center justify-between gap-2 text-[13px] font-semibold">
        <span :class="dim ? 'text-muted-foreground' : 'text-primary'">{{ venue.type }}</span>
        <span class="text-muted-foreground">{{ venue.capacity }} 人</span>
      </div>
      <h3 class="font-brand text-[20px] leading-[30px] font-bold">{{ venue.name }}</h3>
      <HoldCountdown
        v-if="(status === 'held' || status === 'mine') && venue.hold_expires_at"
        :expires-at="venue.hold_expires_at"
        :tone="status"
        class="mt-1"
        @expired="expired = true"
      />
    </div>
    <footer class="flex min-h-[76px] items-center justify-between gap-4 border-t border-border px-6 py-4">
      <PriceTag :amount="venue.price_per_hour" />
      <ActionButton v-if="status === 'free'" kind="book" :to="bookTo">預約</ActionButton>
      <ActionButton v-else-if="status === 'mine'" kind="primary" to="/my/payments?tab=pay">繼續付款</ActionButton>
      <ActionButton v-else kind="ghost" :to="othersTo">看其他時段</ActionButton>
    </footer>
  </article>
</template>
