<script setup lang="ts">
// 後台・退款記錄（設計稿 docs/設計稿/後台_退款記錄.html、功能清單 D3）。
// 退款由系統自動轉帳，這裡只看狀態；帳號只有遮罩後的。確認中超過 30 分鐘的標紅。
// 顧客取消、退款（C2～C4）11/27 上線，這裡看得到資料；「重新查詢」（C4-Q2、審查報告 H1）12/07 做好（ACID 檢查 F12）。
import type { AdminRefunds } from '#shared/types/admin'
import type { RefundStatus } from '#shared/types/status'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '退款記錄｜後台' })

const route = useRoute()
const query = computed(() => ({ month: route.query.month, status: route.query.status }))
const { data } = await useFetch<AdminRefunds>('/api/admin/refunds', { query })

function go(patch: Record<string, string>) {
  const next: Record<string, string> = {}
  for (const [k, v] of Object.entries({ ...route.query, ...patch })) if (typeof v === 'string' && v) next[k] = v
  return navigateTo({ query: next })
}

const STATUS_OPTIONS: [RefundStatus, string][] = [['processing', '處理中'], ['confirming', '確認中'], ['succeeded', '退款成功'], ['failed', '退款失敗']]
const months = recentMonths()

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
      : { tone: 'info', text: '銀行還沒有回覆，退款維持確認中，可以稍後再查。' }
    await refreshNuxtData()
  }
  catch {
    recheckNote.value = { tone: 'error', text: '沒辦法重新查詢，可能狀態已經改變，請重新整理頁面。' }
  }
  finally {
    rechecking.value = null
  }
}

const failureNote = (reason: string | null) => (reason === 'invalid_account' ? '帳號有誤，等顧客修改' : reason === 'retry_limit' ? '重轉 3 次都沒成功，等顧客修改' : '')
</script>

<template>
  <div>
    <PageHead title="退款記錄" description="退款由系統自動轉帳，這裡只看狀態。紅色是 30 分鐘還查不到結果的。">
      <div class="flex flex-wrap items-end gap-2.5">
        <select class="tool-input w-[148px]" aria-label="月份" :value="data?.month" @change="go({ month: ($event.target as HTMLSelectElement).value })">
          <option v-for="m in months" :key="m" :value="m">{{ monthText(m) }}</option>
        </select>
        <select class="tool-input w-[132px]" aria-label="狀態" :value="route.query.status ?? ''" @change="go({ status: ($event.target as HTMLSelectElement).value })">
          <option value="">全部狀態</option>
          <option v-for="[value, label] in STATUS_OPTIONS" :key="value" :value="value">{{ label }}</option>
        </select>
      </div>
    </PageHead>

    <NoticeBox v-if="recheckNote" :tone="recheckNote.tone === 'error' ? 'error' : 'info'" role="status" class="mb-4">{{ recheckNote.text }}</NoticeBox>
    <div v-if="data" class="grid gap-4">
      <AppPanel body="white" class="[&>div]:p-0">
        <p v-if="!data.items.length" class="p-[22px] text-muted-foreground">這個月沒有符合條件的退款。</p>
        <div v-else class="overflow-x-auto">
          <table class="data-table min-w-[900px]">
            <thead>
              <tr><th>申請時間</th><th>退款收據</th><th>顧客</th><th>原付款收據</th><th>退回帳戶</th><th class="!text-right">金額</th><th>狀態</th><th /></tr>
            </thead>
            <tbody>
              <tr v-for="r in data.items" :key="r.id" :class="r.stale && 'alert'">
                <td class="whitespace-nowrap">{{ shortDateTime(r.created_at) }}</td>
                <td class="whitespace-nowrap">{{ r.refund_receipt_no ?? '—' }}</td>
                <td>{{ r.customer }}</td>
                <td class="whitespace-nowrap">{{ r.payment_receipt_no ?? '—' }}</td>
                <td>{{ r.bank }} {{ r.account_masked }}</td>
                <td class="text-right text-[17px] font-bold">{{ money(r.amount) }}</td>
                <td>
                  <StatusChip :status="r.status" size="sm" />
                  <small v-if="r.stale" class="block text-destructive">已查 30 分鐘</small>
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
      <p class="text-[13px] text-muted-foreground">管理者看不到完整帳號，也不能代為退款；退款失敗請顧客在「付／退款」修改帳戶。</p>
    </div>
  </div>
</template>
