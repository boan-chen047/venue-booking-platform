<script setup lang="ts">
// 後台・退款記錄（設計稿 docs/設計稿/後台_退款記錄.html、功能清單 D3）。
// 退款由系統自動轉帳，這裡只看狀態；帳號只有遮罩後的。確認中超過 30 分鐘的標紅。
// 顧客取消、退款（C2～C4）11/27 上線，這裡看得到資料；「重新查詢」（C4-Q2、審查報告 H1）12/07 做好（ACID 檢查 F12）。
// 12/08 分成兩個分頁（第 10 週情境與畫面確認）：「要處理」不分月份、最舊的在最上面，列退款失敗、待退款、
// 確認中超過 30 分鐘、金額不符；「全部記錄」是查詢用的表格。分頁記在網址上（tab=all 是全部記錄）。
// 12/17「全部記錄」改成年、月、日分開查（12/10 需求方確認，跟付款記錄同一套）：退款成功的照轉帳成功的時間，其他照申請時間。
// 打收據編號（退款收據 F、原付款收據 R 開頭）不管年月日。年月日、狀態、關鍵字都記在網址上。
import type { AdminRefunds, AdminRefundTodo } from '#shared/types/admin'
import type { RefundStatus } from '#shared/types/status'
import { periodText } from '#shared/utils/period'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '退款記錄｜後台' })

const route = useRoute()
const query = computed(() => ({ y: route.query.y, m: route.query.m, d: route.query.d, status: route.query.status, q: route.query.q }))
const tab = computed(() => (route.query.tab === 'all' ? 'all' : 'todo'))
const { data } = await useFetch<AdminRefunds>('/api/admin/refunds', { query })

const keyword = ref(typeof route.query.q === 'string' ? route.query.q : '')
/** 改一個條件：其他條件留著，空的不放進網址 */
function go(patch: Record<string, string>) {
  const next: Record<string, string> = {}
  for (const [k, v] of Object.entries({ ...route.query, ...patch })) if (typeof v === 'string' && v) next[k] = v
  return navigateTo({ query: next })
}

const STATUS_OPTIONS: [RefundStatus, string][] = [['processing', '處理中'], ['confirming', '確認中'], ['succeeded', '退款成功'], ['failed', '退款失敗']]
const rangeText = computed(() => (data.value ? periodText(data.value.period) : ''))

// 重新查詢（12/07 ACID 檢查 F12）：確認中超過 30 分鐘、自動查詢已經停了的，用原本的序號向銀行再查一次
const rechecking = ref<number | null>(null)
const recheckNote = ref<{ tone: 'error' | 'info', text: string } | null>(null)
async function recheck(refundId: number) {
  if (rechecking.value !== null) return
  rechecking.value = refundId
  recheckNote.value = null
  try {
    const r = await $fetch<{ result: 'changed' | 'waiting' }>(`/api/admin/refunds/${refundId}/recheck`, { method: 'POST' })
    recheckNote.value = r.result === 'changed'
      ? { tone: 'info', text: '銀行已經回覆，退款狀態已更新。' }
      : { tone: 'info', text: '銀行還沒有回覆，請稍後再查。退款維持確認中。' }
    await refreshNuxtData()
  }
  catch {
    recheckNote.value = { tone: 'error', text: '沒辦法重新查詢，可能狀態已經改變，請重新整理頁面。' }
  }
  finally {
    rechecking.value = null
  }
}

// 狀況標籤：固定寬度只換字（金額不符、確認中逾時標紅）
const TODO_LABEL: Record<AdminRefundTodo['kind'], [label: string, look: string]> = {
  failed: ['退款失敗', 'bg-error-container text-error-foreground'],
  pending: ['待退款', 'bg-hold-bg text-hold-fg'],
  stale: ['確認中', 'bg-destructive text-white'],
  mismatch: ['金額不符', 'bg-destructive text-white'],
}
const TODO_ALERT: AdminRefundTodo['kind'][] = ['stale', 'mismatch']

const failureNote = (reason: string | null) => (reason === 'invalid_account' ? '帳號有誤，等顧客修改' : reason === 'retry_limit' ? '重轉 3 次都沒成功，等顧客修改' : '')
</script>

<template>
  <div>
    <PageHead title="退款記錄" description="退款由系統自動轉帳，這裡只看狀態。紅色是 30 分鐘還查不到結果、或綠界收到的金額跟資料庫不符的。">
      <form v-if="tab === 'all'" class="flex flex-wrap items-end gap-2.5" role="search" @submit.prevent="go({ q: keyword.trim() })">
        <PeriodPicker :period="data?.period" @change="go" />
        <select class="tool-input w-[132px]" aria-label="狀態" :value="route.query.status ?? ''" @change="go({ status: ($event.target as HTMLSelectElement).value })">
          <option value="">全部狀態</option>
          <option v-for="[value, label] in STATUS_OPTIONS" :key="value" :value="value">{{ label }}</option>
        </select>
        <input v-model="keyword" class="tool-input w-[190px] font-medium" type="search" aria-label="收據編號或姓名" placeholder="收據編號或姓名">
        <ActionButton kind="ghost" type="submit" class="h-11 w-[72px]">搜尋</ActionButton>
      </form>
    </PageHead>

    <div class="mb-4 flex gap-2" role="tablist" aria-label="退款記錄分頁">
      <NuxtLink
        role="tab" :aria-selected="tab === 'todo'" :to="{ query: { ...route.query, tab: undefined } }"
        :class="['inline-flex h-10 w-[132px] items-center justify-center rounded-full text-[14px] font-bold', tab === 'todo' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground']"
      >要處理（{{ data?.todo.length ?? 0 }}）</NuxtLink>
      <NuxtLink
        role="tab" :aria-selected="tab === 'all'" :to="{ query: { ...route.query, tab: 'all' } }"
        :class="['inline-flex h-10 w-[132px] items-center justify-center rounded-full text-[14px] font-bold', tab === 'all' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground']"
      >全部記錄</NuxtLink>
    </div>

    <NoticeBox v-if="recheckNote" :tone="recheckNote.tone === 'error' ? 'error' : 'info'" role="status" class="mb-4">{{ recheckNote.text }}</NoticeBox>
    <div v-if="data && tab === 'todo'" class="grid gap-4">
      <AppPanel body="white" class="[&>div]:p-0">
        <p v-if="!data.todo.length" class="p-[22px] text-muted-foreground">目前沒有要處理的退款。</p>
        <div v-else class="overflow-x-auto">
          <table class="data-table min-w-[760px]">
            <thead>
              <tr><th>時間</th><th>顧客</th><th class="!text-right">金額</th><th>狀況</th><th /></tr>
            </thead>
            <tbody>
              <tr v-for="t in data.todo" :key="t.key" :class="TODO_ALERT.includes(t.kind) && 'alert'">
                <td class="whitespace-nowrap">{{ shortDateTime(t.time) }}</td>
                <td>{{ t.customer }}</td>
                <td class="text-right">
                  <span class="text-[17px] font-bold">{{ t.amount === null ? '實收不明' : money(t.amount) }}</span>
                  <small v-if="t.expected_amount !== null" class="block text-destructive">資料庫是 {{ money(t.expected_amount) }}</small>
                </td>
                <td>
                  <span :class="['inline-flex h-7 w-24 items-center justify-center rounded-full text-[12px] font-bold whitespace-nowrap', TODO_LABEL[t.kind][1]]">{{ TODO_LABEL[t.kind][0] }}</span>
                  <small :class="['block', TODO_ALERT.includes(t.kind) ? 'text-destructive' : 'text-muted-foreground']">{{ t.note }}</small>
                </td>
                <td>
                  <ActionButton v-if="t.kind === 'stale' && t.refund_id !== null" kind="primary" size="sm" class="w-24" :disabled="rechecking !== null" @click="recheck(t.refund_id)">
                    {{ rechecking === t.refund_id ? '查詢中…' : '重新查詢' }}
                  </ActionButton>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </AppPanel>
      <p class="text-[13px] text-muted-foreground">退款失敗、待退款要等顧客在「付／退款」填（修改）帳戶；金額不符只標示，系統不會自動退款。</p>
    </div>

    <div v-if="data && tab === 'all'" class="grid gap-4">
      <NoticeBox v-if="data.by_receipt" tone="info">用收據編號找，不看年月日。</NoticeBox>
      <AppPanel body="white" class="[&>div]:p-0">
        <p v-if="!data.items.length" class="p-[22px] text-muted-foreground">{{ data.by_receipt ? '找不到這個收據編號的退款。' : `${rangeText}沒有符合條件的退款。` }}</p>
        <div v-else class="overflow-x-auto">
          <table class="data-table min-w-[900px]">
            <thead>
              <tr><th>時間</th><th>退款收據</th><th>顧客</th><th>原付款收據</th><th>退回帳戶</th><th class="!text-right">金額</th><th>狀態</th><th /></tr>
            </thead>
            <tbody>
              <tr v-for="r in data.items" :key="r.id" :class="r.stale && 'alert'">
                <td class="whitespace-nowrap">
                  {{ shortDateTime(r.time) }}
                  <small v-if="r.status === 'succeeded'" class="block text-muted-foreground">轉帳成功</small>
                </td>
                <td class="whitespace-nowrap">{{ r.refund_receipt_no ?? '—' }}</td>
                <td>{{ r.customer }}</td>
                <td class="whitespace-nowrap">{{ r.payment_receipt_no ?? '—' }}</td>
                <td>{{ r.bank }} {{ r.account_masked }}</td>
                <td class="text-right text-[17px] font-bold">{{ money(r.amount) }}</td>
                <td>
                  <StatusChip :status="r.status" size="sm" />
                  <small v-if="r.stale" class="block text-destructive">確認中超過 30 分鐘</small>
                  <small v-else-if="failureNote(r.failure_reason)" class="block text-muted-foreground">{{ failureNote(r.failure_reason) }}</small>
                </td>
                <td>
                  <ActionButton v-if="r.stale" kind="primary" size="sm" class="w-24" :disabled="rechecking !== null" @click="recheck(r.id)">
                    {{ rechecking === r.id ? '查詢中…' : '重新查詢' }}
                  </ActionButton>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </AppPanel>
      <p v-if="data.truncated" class="text-[13px] text-muted-foreground">符合的超過 1000 筆，只列最新的 1000 筆；請把日期縮小一點。</p>
      <p class="text-[13px] text-muted-foreground">時間：退款成功的是轉帳成功的時間，其他是申請時間。管理者看不到完整帳號，也不能代為退款；退款失敗請顧客在「付／退款」修改帳戶。</p>
    </div>
  </div>
</template>
