<script setup lang="ts">
// 後台・付款記錄（設計稿 docs/設計稿/後台_付款記錄.html、功能清單 D2）。
// 一個月的所有線上付款，可以依狀態、收據編號或姓名找。紅色的列要管理者處理：綠界收到的金額跟資料庫對不上（金額不符，
// 12/08 決定先只標紅、不做後續的核實退款流程）、付款確認逾時（綠界導回時說付款成功、查了 3 次都說沒付，預約已失效）、
// 需人工對帳（對帳 24 小時還不知道有沒有付）。
// 年、月、日分開查（12/10 需求方確認，跟退款記錄同一套）：付款過的照入帳時間、還沒付款的照建立時間。
// 打收據編號（R 開頭）不管年月日。年月日、狀態、關鍵字都記在網址上。
// 12/16 加「付款方式」欄（畫面二）；綠界訂單挪到最後一欄。
import type { AdminPaymentStatus, AdminPayments } from '#shared/types/admin'
import { periodText } from '#shared/utils/period'
import { formatHour, formatSlotDate } from '#shared/utils/slot'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '付款記錄｜後台' })

const route = useRoute()
const query = computed(() => ({ y: route.query.y, m: route.query.m, d: route.query.d, status: route.query.status, q: route.query.q }))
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
  // 12/07 ACID 檢查：金額不符直接寫原因（D2 情境），重複付款是等顧客填帳戶退款；對帳查不出結果的要人工對帳。
  // 「金額不符待退」是核實後的狀態，12/08 起後台不做核實，暫時不會出現（資料庫函式留著，之後要做可以直接接回）
  anomaly: ['金額不符', 'bg-destructive text-white'],
  mismatch_refund: ['金額不符待退', 'bg-hold-bg text-hold-fg'],
  duplicate: ['重複付款待退', 'bg-hold-bg text-hold-fg'],
  unresolved: ['需人工對帳', 'bg-destructive text-white'],
  confirm_timeout: ['付款確認逾時', 'bg-destructive text-white'],
  // 預約先失效、才被導回的付款（11/29）：跟「還沒付款」同色、不算異常。標籤配合固定寬度，最多 6 個字
  late_checking: ['確認中', 'bg-hold-bg text-hold-fg'],
  late_unconfirmed: ['未查到付款', 'bg-hold-bg text-hold-fg'],
}
// 篩選選單不放「金額不符待退」：12/08 起不做核實，這個狀態不會出現
const FILTERS = (Object.keys(STATUS) as AdminPaymentStatus[]).filter(k => k !== 'mismatch_refund')
const rangeText = computed(() => (data.value ? periodText(data.value.period) : ''))

type Item = AdminPayments['items'][number]

const busy = ref<number | null>(null)
const notice = ref<{ tone: 'error' | 'info', text: string } | null>(null)

// 重新向綠界查詢（需人工對帳、付款確認逾時、未查到付款的）：查到已付款就照付款成功處理，其他結果只顯示、不改資料
const RECHECK_TEXT: Record<string, string> = {
  paid: '綠界查到已付款，預約已成立。',
  refund_pending: '綠界查到已付款，但預約已經不能成立，改成待退款，顧客填帳戶後退款。',
  duplicate_paid: '綠界查到已付款，這筆預約已經由別筆付款成立，記成重複付款，等顧客填帳戶退款。',
  already_paid: '這筆已經入帳過了。',
  amount_mismatch: '綠界查到已付款，但金額跟預約不符，維持「金額不符」。',
  unpaid: '綠界說這筆還沒付款，沒有改任何資料。',
  unknown: '綠界回了不認得的結果，沒有改任何資料，請到綠界後台核對。',
  no_response: '綠界沒有回應，沒有改任何資料，請稍後再試。',
  retry_later: '入帳時遇到別的預約正在處理，請稍後再試一次。',
}
const RECHECKABLE: AdminPaymentStatus[] = ['unresolved', 'confirm_timeout', 'late_unconfirmed']
async function recheck(p: Item) {
  if (busy.value !== null) return
  busy.value = p.payment_id
  notice.value = null
  try {
    const { result } = await $fetch<{ result: string }>(`/api/admin/payments/${p.payment_id}/recheck`, { method: 'POST' })
    notice.value = { tone: 'info', text: `訂單 ${p.merchant_trade_no}：${RECHECK_TEXT[result] ?? '查詢完成。'}` }
    await refreshNuxtData()
  }
  catch {
    notice.value = { tone: 'error', text: '沒辦法重新查詢這筆付款，可能狀態已經改變，請重新整理頁面。' }
  }
  finally {
    busy.value = null
  }
}
const ALERT: AdminPaymentStatus[] = ['anomaly', 'confirm_timeout', 'unresolved']
</script>

<template>
  <div>
    <PageHead title="付款記錄" description="所有線上付款都在這裡對帳。紅色是要處理的：金額跟資料庫對不上、付款確認逾時，或需要人工對帳。">
      <form class="flex flex-wrap items-end gap-2.5" role="search" @submit.prevent="go({ q: keyword.trim() })">
        <PeriodPicker :period="data?.period" @change="go" />
        <select class="tool-input w-[132px]" aria-label="狀態" :value="route.query.status ?? ''" @change="go({ status: ($event.target as HTMLSelectElement).value })">
          <option value="">全部狀態</option>
          <option v-for="key in FILTERS" :key="key" :value="key">{{ STATUS[key][0] }}</option>
        </select>
        <input v-model="keyword" class="tool-input w-[190px] font-medium" type="search" aria-label="收據編號或姓名" placeholder="收據編號或姓名">
        <ActionButton kind="ghost" type="submit" class="h-11 w-[72px]">搜尋</ActionButton>
      </form>
    </PageHead>

    <NoticeBox v-if="notice" :tone="notice.tone" class="mb-4">{{ notice.text }}</NoticeBox>
    <div v-if="data" class="grid gap-5">
      <div class="grid gap-[18px] md:grid-cols-3">
        <AdminKpi :label="`${rangeText}已收款`" :value="money(data.kpi.received)" />
        <AdminKpi label="付款成功筆數" :value="String(data.kpi.count)" />
        <AdminKpi label="異常要處理" :value="String(data.kpi.anomalies)" :alert="data.kpi.anomalies > 0" />
      </div>

      <NoticeBox v-if="data.by_receipt" tone="info">用收據編號找，不看年月日。上面的已收款、筆數還是 {{ rangeText }}的。</NoticeBox>
      <AppPanel body="white" class="[&>div]:p-0">
        <p v-if="!data.items.length" class="p-[22px] text-muted-foreground">{{ data.by_receipt ? '找不到這個收據編號的付款。' : `${rangeText}沒有符合條件的付款。` }}</p>
        <div v-else class="overflow-x-auto">
          <table class="data-table min-w-[980px]">
            <thead>
              <tr><th>時間</th><th>收據編號</th><th>顧客</th><th>場地與時段</th><th>付款方式</th><th class="!text-right">金額</th><th>狀態</th><th>綠界訂單</th></tr>
            </thead>
            <tbody>
              <tr v-for="p in data.items" :key="p.key" :class="ALERT.includes(p.status) && 'alert'">
                <td class="whitespace-nowrap">{{ shortDateTime(p.time) }}</td>
                <td class="whitespace-nowrap">{{ p.receipt_no ?? '—' }}</td>
                <td>
                  {{ p.customer }}
                  <small v-if="p.receipt_name" class="block text-muted-foreground">收據姓名：{{ p.receipt_name }}</small>
                </td>
                <td>{{ p.venue }}・{{ formatSlotDate(p.date) }} {{ formatHour(p.start_hour) }}–{{ formatHour(p.start_hour + p.hours) }}</td>
                <td class="whitespace-nowrap">{{ p.method ?? '—' }}</td>
                <td class="text-right">
                  <span class="text-[17px] font-bold">{{ money(p.amount) }}</span>
                  <small v-if="p.status === 'anomaly' && p.received_amount === null" class="block text-destructive">實收不明</small>
                  <small v-if="p.expected_amount !== null" class="block text-destructive">資料庫是 {{ money(p.expected_amount) }}</small>
                </td>
                <td>
                  <span :class="['inline-flex h-7 w-24 items-center justify-center rounded-full text-[12px] font-bold whitespace-nowrap', STATUS[p.status][1]]">{{ STATUS[p.status][0] }}</span>
                  <!-- 金額不符也可以重新查詢（Codex 第 4、6 輪）：綠界後來查到的金額對了就照一般付款入帳；還是不符就更新實收金額
                       （舊版回填的金額可能是較早那則通知的）。12/08 起不做「核實並退款」，只標紅讓管理者看得到 -->
                  <ActionButton v-if="RECHECKABLE.includes(p.status) || p.status === 'anomaly'" kind="ghost" size="sm" class="mt-1.5 w-24" :disabled="busy !== null" @click="recheck(p)">
                    {{ busy === p.payment_id ? '查詢中…' : '重新查詢' }}
                  </ActionButton>
                </td>
                <td class="whitespace-nowrap text-[13px] text-muted-foreground">{{ p.merchant_trade_no }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </AppPanel>
      <p v-if="data.truncated" class="text-[13px] text-muted-foreground">符合的超過 1000 筆，只列最新的 1000 筆；請把日期縮小一點。</p>
    </div>
  </div>
</template>
