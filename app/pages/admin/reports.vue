<script setup lang="ts">
// 後台・報表（設計稿 docs/設計稿/後台_報表.html、功能清單 D2）。
// 可以看某一天或某個月：收款、已退款（只算轉帳成功）、退款處理中、淨收入、各場地使用率。
// 12/16 照 D2 情境改成四個數字（退款處理中原本只是一行小字），名稱跟情境一樣；淨收入只扣真的退出去的錢。
// 看的是哪一段時間記在網址上（?period=day&date=… 或 ?month=…）。
import type { AdminReport } from '#shared/types/admin'
import { formatSlotDate, todayTaipei } from '#shared/utils/slot'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '報表｜後台' })

const route = useRoute()
const query = computed(() => ({ period: route.query.period, date: route.query.date, month: route.query.month }))
const { data } = await useFetch<AdminReport>('/api/admin/reports', { query })

const months = recentMonths()
const PERIODS = [{ key: 'day', label: '某一天' }, { key: 'month', label: '某個月' }] as const
const setPeriod = (period: 'day' | 'month') => navigateTo({ query: period === 'day' ? { period: 'day', date: todayTaipei() } : {} })

const rangeText = computed(() => (data.value ? (data.value.period === 'day' ? formatSlotDate(data.value.value) : monthText(data.value.value)) : ''))
</script>

<template>
  <div>
    <PageHead title="營收與使用率" :description="`${rangeText}的收款、退款和各場地使用率。`">
      <div class="flex flex-wrap items-end gap-2.5">
        <SegmentTabs :tabs="PERIODS" :active="data?.period" label="期間" panel-id="report-panel" tab-class="w-[88px]" @select="setPeriod" />
        <input
          v-if="data?.period === 'day'"
          class="tool-input"
          type="date"
          aria-label="日期"
          :value="data.value"
          @change="navigateTo({ query: { period: 'day', date: ($event.target as HTMLInputElement).value || todayTaipei() } })"
        >
        <select v-else class="tool-input w-[148px]" aria-label="月份" :value="data?.value" @change="navigateTo({ query: { month: ($event.target as HTMLSelectElement).value } })">
          <option v-for="m in months" :key="m" :value="m">{{ monthText(m) }}</option>
        </select>
      </div>
    </PageHead>

    <!-- tabindex="0"：報表裡沒有能按的東西，用 Tab 也要能從分頁籤進到內容 -->
    <div
      v-if="data" id="report-panel" class="grid gap-5 rounded-2xl focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-ring"
      role="tabpanel" tabindex="0" :aria-labelledby="tabId('report-panel', data.period)"
    >
      <div class="grid gap-[18px] sm:grid-cols-2 xl:grid-cols-4">
        <AdminKpi label="收款" :value="money(data.received)" />
        <AdminKpi label="已退款" :value="money(data.refunded)" :alert="data.refunded > 0" />
        <AdminKpi label="退款處理中" :value="money(data.refunding)" />
        <AdminKpi label="淨收入" :value="money(data.net)" />
      </div>
      <p class="text-[13px] text-muted-foreground">已退款只算轉帳成功的；退款處理中的錢還沒離開帳戶，不從淨收入扣。收款照入帳時間、已退款照轉帳成功的時間分。</p>

      <AppPanel title="各場地使用率" body="white">
        <template #actions><p class="text-[13px] text-muted-foreground">已付款時數 ÷（開放時數 − 暫停開放時數）</p></template>
        <p v-if="!data.venues.length" class="text-muted-foreground">還沒有啟用的場地。</p>
        <ul class="grid gap-4">
          <li v-for="v in data.venues" :key="v.id" class="grid grid-cols-[minmax(0,120px)_1fr_64px] items-center gap-3.5">
            <b class="truncate">{{ v.name }}</b>
            <div class="h-[18px] overflow-hidden rounded-full bg-surface-high" role="img" :aria-label="`${v.paid_hours} 小時，共 ${v.open_hours} 小時`">
              <div class="h-full rounded-full bg-primary" :style="{ width: `${Math.min(v.usage_pct, 100)}%` }" />
            </div>
            <span class="text-right text-[20px] font-bold tabular-nums">{{ v.usage_pct }}%</span>
          </li>
        </ul>
      </AppPanel>

      <p class="text-[13px] text-muted-foreground">每月 1 日會自動把上個月的月報表存到 Google 雲端硬碟（排程紀錄看得到結果）。</p>
    </div>
  </div>
</template>
