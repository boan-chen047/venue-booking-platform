<script setup lang="ts">
// 後台・付款記錄（設計稿 docs/設計稿/後台_付款記錄.html、功能清單 D2）。
// 一個月的所有線上付款，可以依狀態、收據編號或姓名找。紅色的列要管理者處理：綠界收到的金額跟資料庫對不上（金額不符，
// 核對後按「核實並退款」）、付款確認逾時（綠界導回時說付款成功、查了 3 次都說沒付，預約已失效）、
// 需人工對帳（對帳 24 小時還不知道有沒有付）。
// 月份、狀態、關鍵字都記在網址上。
import type { AdminPaymentStatus, AdminPayments } from '#shared/types/admin'
import { formatHour, formatSlotDate } from '#shared/utils/slot'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '付款記錄｜後台' })

const route = useRoute()
const query = computed(() => ({ month: route.query.month, status: route.query.status, q: route.query.q }))
const { data } = await useFetch<AdminPayments>('/api/admin/payments', { query })

const keyword = ref(typeof route.query.q === 'string' ? route.query.q : '')
/** 改一個條件：其他條件留著，空的不放進網址 */
function go(patch: Record<string, string>) {
  const next: Record<string, string> = {}
  for (const [k, v] of Object.entries({ ...route.query, ...patch })) if (typeof v === 'string' && v) next[k] = v
  return navigateTo({ query: next })
}

const STATUS: Record<AdminPaymentStatus, [label: string, look: string]> = {
  paid: ['已付款', 'bg-free-bg text-free-fg'],
  refunded: ['已全額退款', 'bg-off-bg text-off-fg'],
  pending: ['還沒付款', 'bg-hold-bg text-hold-fg'],
  failed: ['付款失敗', 'bg-error-container text-error-foreground'],
  // 12/07 ACID 檢查：金額不符直接寫原因（D2 情境），核實後、重複付款是等顧客填帳戶退款；對帳查不出結果的要人工對帳
  anomaly: ['金額不符', 'bg-destructive text-white'],
  mismatch_refund: ['金額不符待退', 'bg-hold-bg text-hold-fg'],
  duplicate: ['重複付款待退', 'bg-hold-bg text-hold-fg'],
  unresolved: ['需人工對帳', 'bg-destructive text-white'],
  confirm_timeout: ['付款確認逾時', 'bg-destructive text-white'],
  // 預約先失效、才被導回的付款（11/29）：跟「還沒付款」同色、不算異常。標籤配合固定寬度，最多 6 個字
  late_checking: ['確認中', 'bg-hold-bg text-hold-fg'],
  late_unconfirmed: ['未查到付款', 'bg-hold-bg text-hold-fg'],
}
const months = recentMonths()

// 核實金額不符（12/07 ACID 檢查 F1）：到綠界後台核對實際收到的金額後才按，按了顧客就可以填帳戶、退回實收金額
const accepting = ref<number | null>(null)
const acceptError = ref<string | null>(null)
async function accept(paymentId: number) {
  if (accepting.value !== null) return
  if (!window.confirm('確定已經在綠界後台核對過實際收到的金額？核實後顧客可以填退款帳戶，退回綠界實際收到的金額。')) return
  accepting.value = paymentId
  acceptError.value = null
  try {
    await $fetch(`/api/admin/payments/${paymentId}/accept-mismatch`, { method: 'POST' })
    await refreshNuxtData()
  }
  catch {
    acceptError.value = '沒辦法核實這筆付款，可能狀態已經改變，請重新整理頁面。'
  }
  finally {
    accepting.value = null
  }
}
</script>

<template>
  <div>
    <PageHead title="付款記錄" description="所有線上付款都在這裡對帳。紅色是要處理的：金額跟資料庫對不上，或付款確認逾時。">
      <form class="flex flex-wrap items-end gap-2.5" role="search" @submit.prevent="go({ q: keyword.trim() })">
        <select class="tool-input w-[148px]" aria-label="月份" :value="data?.month" @change="go({ month: ($event.target as HTMLSelectElement).value })">
          <option v-for="m in months" :key="m" :value="m">{{ monthText(m) }}</option>
        </select>
        <select class="tool-input w-[132px]" aria-label="狀態" :value="route.query.status ?? ''" @change="go({ status: ($event.target as HTMLSelectElement).value })">
          <option value="">全部狀態</option>
          <option v-for="(s, key) in STATUS" :key="key" :value="key">{{ s[0] }}</option>
        </select>
        <input v-model="keyword" class="tool-input w-[190px] font-medium" type="search" aria-label="收據編號或姓名" placeholder="收據編號或姓名">
        <ActionButton kind="ghost" type="submit" class="h-11 w-[72px]">搜尋</ActionButton>
      </form>
    </PageHead>

    <NoticeBox v-if="acceptError" tone="error" role="alert" class="mb-4">{{ acceptError }}</NoticeBox>
    <div v-if="data" class="grid gap-5">
      <div class="grid gap-[18px] md:grid-cols-3">
        <AdminKpi :label="`${monthText(data.month)}已收款`" :value="money(data.kpi.received)" />
        <AdminKpi label="付款成功筆數" :value="String(data.kpi.count)" />
        <AdminKpi label="異常要處理" :value="String(data.kpi.anomalies)" :alert="data.kpi.anomalies > 0" />
      </div>

      <AppPanel body="white" class="[&>div]:p-0">
        <p v-if="!data.items.length" class="p-[22px] text-muted-foreground">這個月沒有符合條件的付款。</p>
        <div v-else class="overflow-x-auto">
          <table class="data-table min-w-[860px]">
            <thead>
              <tr><th>時間</th><th>收據編號</th><th>顧客</th><th>場地與時段</th><th>綠界訂單</th><th class="!text-right">金額</th><th>狀態</th></tr>
            </thead>
            <tbody>
              <tr v-for="p in data.items" :key="p.key" :class="(p.status === 'anomaly' || p.status === 'confirm_timeout') && 'alert'">
                <td class="whitespace-nowrap">{{ shortDateTime(p.time) }}</td>
                <td class="whitespace-nowrap">{{ p.receipt_no ?? '—' }}</td>
                <td>
                  {{ p.customer }}
                  <small v-if="p.receipt_name" class="block text-muted-foreground">收據姓名：{{ p.receipt_name }}</small>
                </td>
                <td>{{ p.venue }}・{{ formatSlotDate(p.date) }} {{ formatHour(p.start_hour) }}–{{ formatHour(p.start_hour + p.hours) }}</td>
                <td class="whitespace-nowrap">{{ p.merchant_trade_no }}</td>
                <td class="text-right">
                  <span class="text-[17px] font-bold">{{ money(p.amount) }}</span>
                  <small v-if="p.expected_amount !== null" class="block text-destructive">資料庫是 {{ money(p.expected_amount) }}</small>
                </td>
                <td>
                  <span :class="['inline-flex h-7 w-24 items-center justify-center rounded-full text-[12px] font-bold whitespace-nowrap', STATUS[p.status][1]]">{{ STATUS[p.status][0] }}</span>
                  <ActionButton v-if="p.status === 'anomaly'" kind="ghost" size="sm" class="mt-1.5 w-24" :disabled="accepting !== null" @click="accept(p.payment_id)">
                    {{ accepting === p.payment_id ? '核實中…' : '核實並退款' }}
                  </ActionButton>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </AppPanel>
    </div>
  </div>
</template>
