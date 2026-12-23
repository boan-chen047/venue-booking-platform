<script setup lang="ts">
// 後台會員資料的預約、付款、退款明細（D4 規則 1，12/23）：三個分頁，新的在前。
// 先列 5 筆，按「再看」全部展開；後端各最多給 50 筆，更早的到預約總覽、付款記錄、退款記錄查。
import type { AdminUserRecords } from '#shared/types/admin'
import { formatHour, formatSlotDate } from '#shared/utils/slot'

const props = defineProps<{ records: AdminUserRecords }>()

type Tab = keyof AdminUserRecords
const TEXT: Record<Tab, { label: string, page: string }> = {
  bookings: { label: '預約', page: '預約總覽' },
  payments: { label: '付款', page: '付款記錄' },
  refunds: { label: '退款', page: '退款記錄' },
}
const PANEL = 'member-records'
const FIRST = 5
const tab = ref<Tab>('bookings')
const all = ref(false)
const tabs = computed(() => (Object.keys(TEXT) as Tab[]).map(key => ({ key, label: `${TEXT[key].label} ${props.records[key].total}` })))
const current = computed(() => props.records[tab.value])
function cut<T>(items: T[]): T[] {
  return all.value ? items : items.slice(0, FIRST)
}
const more = computed(() => (all.value ? 0 : Math.max(current.value.items.length - FIRST, 0)))

function switchTab(key: Tab) {
  tab.value = key
  all.value = false
}

const slotText = (s: { date: string, start_hour: number, hours: number }) => `${formatSlotDate(s.date)} ${formatHour(s.start_hour)}–${formatHour(s.start_hour + s.hours)}`
const ROW = 'border-t border-border py-3 first:border-t-0 first:pt-0'
// 狀態只跟第一行並排：下面的時段、帳號用整個寬度，手機上才不會折成兩行
const HEAD = 'flex items-center justify-between gap-3'
</script>

<template>
  <AppPanel title="預約與付款" body="white">
    <div class="grid gap-4">
      <SegmentTabs :tabs="tabs" :active="tab" label="預約、付款或退款" :panel-id="PANEL" class="w-full" tab-class="flex-1" @select="switchTab" />
      <div :id="PANEL" role="tabpanel" :aria-labelledby="tabId(PANEL, tab)" class="grid gap-3">
        <p v-if="!current.items.length" class="text-muted-foreground">沒有{{ TEXT[tab].label }}紀錄。</p>

        <ul v-else-if="tab === 'bookings'">
          <li v-for="b in cut(records.bookings.items)" :key="b.id" :class="ROW">
            <div :class="HEAD">
              <p class="min-w-0 font-bold">{{ b.venue }}</p>
              <StatusChip :status="b.status" size="sm" />
            </div>
            <p class="text-[14px]">{{ slotText(b) }}・{{ money(b.amount) }}</p>
            <p class="text-[13px] text-muted-foreground">{{ dateTimeText(b.time) }} 送出</p>
          </li>
        </ul>

        <ul v-else-if="tab === 'payments'">
          <li v-for="p in cut(records.payments.items)" :key="p.id" :class="ROW">
            <div :class="HEAD">
              <p class="min-w-0 font-bold">{{ money(p.amount) }}</p>
              <span :class="['inline-flex h-7 w-24 items-center justify-center rounded-full text-[12px] font-bold whitespace-nowrap', ADMIN_PAYMENT_STATUS[p.status][1]]">{{ ADMIN_PAYMENT_STATUS[p.status][0] }}</span>
            </div>
            <p class="text-[14px]">{{ p.venue }}・{{ slotText(p) }}</p>
            <p class="text-[13px] text-muted-foreground">
              {{ dateTimeText(p.time) }}
              <NuxtLink v-if="p.receipt_no" :to="{ path: '/admin/payments', query: { q: p.receipt_no } }" class="ml-1.5 font-semibold whitespace-nowrap text-primary underline">{{ p.receipt_no }}</NuxtLink>
            </p>
          </li>
        </ul>

        <ul v-else>
          <li v-for="r in cut(records.refunds.items)" :key="r.id" :class="ROW">
            <div :class="HEAD">
              <p class="min-w-0 font-bold">{{ money(r.amount) }}</p>
              <StatusChip :status="r.status" size="sm" />
            </div>
            <p class="text-[14px]">{{ r.venue }}・{{ slotText(r) }}</p>
            <p class="text-[14px]">退回 {{ r.bank }} {{ r.account_masked }}</p>
            <p class="text-[13px] text-muted-foreground">
              {{ dateTimeText(r.time) }}
              <NuxtLink v-if="r.refund_receipt_no" :to="{ path: '/admin/refunds', query: { tab: 'all', q: r.refund_receipt_no } }" class="ml-1.5 font-semibold whitespace-nowrap text-primary underline">{{ r.refund_receipt_no }}</NuxtLink>
            </p>
          </li>
        </ul>

        <ActionButton v-if="more" kind="ghost" size="wide" @click="all = true">再看 {{ more }} 筆</ActionButton>
        <p v-else-if="current.total > current.items.length" class="text-[13px] text-muted-foreground">只列最新的 {{ current.items.length }} 筆，更早的請到「{{ TEXT[tab].page }}」查。</p>
      </div>
    </div>
  </AppPanel>
</template>
