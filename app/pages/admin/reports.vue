<script setup lang="ts">
// 後台・報表（設計稿 docs/設計稿/後台_報表.html、功能清單 D2）。
// 可以看某一天或某個月：已收款、已退款（只算轉帳成功）、實收淨額、各場地使用率。
// 看的是哪一段時間記在網址上（?period=day&date=… 或 ?month=…）。
import type { AdminReport } from '#shared/types/admin'
import { formatSlotDate, todayTaipei } from '#shared/utils/slot'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '報表｜後台' })

const route = useRoute()
const query = computed(() => ({ period: route.query.period, date: route.query.date, month: route.query.month }))
const { data } = await useFetch<AdminReport>('/api/admin/reports', { query })

const months = recentMonths()
const setPeriod = (period: 'day' | 'month') => navigateTo({ query: period === 'day' ? { period: 'day', date: todayTaipei() } : {} })

const rangeText = computed(() => (data.value ? (data.value.period === 'day' ? formatSlotDate(data.value.value) : monthText(data.value.value)) : ''))
</script>

<template>
  <div>
    <PageHead title="營收與使用率" :description="`${rangeText}的收款、退款和各場地使用率。`">
      <div class="flex flex-wrap items-end gap-2.5">
        <div class="inline-flex gap-1 rounded-[14px] bg-[#E3ECF7] p-1" role="tablist" aria-label="期間">
          <button
            v-for="[key, label] in ([['day', '某一天'], ['month', '某個月']] as const)"
            :key="key"
            type="button"
            role="tab"
            :aria-selected="data?.period === key"
            class="h-10 w-[88px] cursor-pointer rounded-[10px] font-bold whitespace-nowrap focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring"
            :class="data?.period === key ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'"
            @click="setPeriod(key)"
          >
            {{ label }}
          </button>
        </div>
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

    <div v-if="data" class="grid gap-5">
      <div class="grid gap-[18px] md:grid-cols-3">
        <AdminKpi label="已收款" :value="money(data.received)" />
        <AdminKpi label="已退款（轉帳成功）" :value="data.refunded ? `−${money(data.refunded)}` : '$0'" :alert="data.refunded > 0" />
        <AdminKpi label="實收淨額" :value="money(data.net)" />
      </div>
      <p v-if="data.refunding" class="text-sm text-muted-foreground">另外有 {{ money(data.refunding) }} 的退款還在處理中，轉帳成功後才算進「已退款」。</p>

      <AppPanel title="各場地使用率" body="white">
        <template #actions><p class="text-sm text-muted-foreground">已付款時數 ÷（開放時數 − 暫停開放時數）</p></template>
        <p v-if="!data.venues.length" class="text-muted-foreground">還沒有啟用的場地。</p>
        <ul class="grid gap-4">
          <li v-for="v in data.venues" :key="v.id" class="grid grid-cols-[minmax(0,120px)_1fr_64px] items-center gap-3.5">
            <b class="truncate">{{ v.name }}</b>
            <div class="h-[18px] overflow-hidden rounded-full bg-[#E3ECF7]" role="img" :aria-label="`${v.paid_hours} 小時，共 ${v.open_hours} 小時`">
              <div class="h-full rounded-full bg-gradient-to-r from-brand-deep to-brand" :style="{ width: `${Math.min(v.usage_pct, 100)}%` }" />
            </div>
            <span class="text-right text-[22px] font-bold italic">{{ v.usage_pct }}%</span>
          </li>
        </ul>
      </AppPanel>

      <p class="text-sm text-muted-foreground">每月 1 日自動把月報表存到 Google Drive 的功能還沒做。</p>
    </div>
  </div>
</template>
