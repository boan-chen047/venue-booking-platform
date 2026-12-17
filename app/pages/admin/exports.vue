<script setup lang="ts">
// 後台・排程紀錄（第 9 頁，11/26 新增；E4 資料備份，12/10 需求方看過畫面）。
// 每天 00:00 把前一天的預約、付款、退款備份到 Google Drive；每月 1 日產生上個月的月報表。
// 失敗的整列標紅、寫原因，可以按「重新備份」（覆蓋同一天的檔案和紀錄，會記進操作紀錄）。
// 推播失敗的提醒是第 11 週 LINE 提醒做好後才放進來。
import type { AdminExports } from '#shared/types/admin'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '排程紀錄｜後台' })

const route = useRoute()
const query = computed(() => ({ month: route.query.month }))
const { data, refresh } = await useFetch<AdminExports>('/api/admin/exports', { query })
const months = recentMonths()

const retrying = ref<number | null>(null)
const note = ref<{ tone: 'error' | 'info', text: string } | null>(null)
async function retry(id: number) {
  if (retrying.value !== null) return
  retrying.value = id
  note.value = null
  try {
    const r = await $fetch<{ status: 'success' | 'failed', error: string | null }>(`/api/admin/exports/${id}/retry`, { method: 'POST' })
    note.value = r.status === 'success'
      ? { tone: 'info', text: '重新備份成功。' }
      : { tone: 'error', text: `重新備份還是失敗：${r.error ?? '請稍後再試'}` }
    await refresh()
  }
  catch {
    note.value = { tone: 'error', text: '沒辦法重新備份，可能已經備份成功了，請重新整理頁面。' }
  }
  finally {
    retrying.value = null
  }
}

/** 2026-11-05 → 11/05；2026-11 → 11 月 */
const periodText = (kind: 'daily' | 'monthly', period: string) => (kind === 'daily' ? period.slice(5).replace('-', '/') : `${Number(period.slice(5))} 月`)
</script>

<template>
  <div>
    <PageHead title="排程紀錄" description="每天 00:00 把前一天的資料備份到 Google Drive；每月 1 日產生上個月的月報表。失敗的可以按「重新備份」。">
      <select class="tool-input w-[148px]" aria-label="月份" :value="data?.month" @change="navigateTo({ query: { month: ($event.target as HTMLSelectElement).value } })">
        <option v-for="m in months" :key="m" :value="m">{{ monthText(m) }}</option>
      </select>
    </PageHead>

    <NoticeBox v-if="note" :tone="note.tone" role="status" class="mb-4">{{ note.text }}</NoticeBox>
    <div v-if="data" class="grid gap-4">
      <AppPanel body="white" class="[&>div]:p-0">
        <p v-if="!data.items.length" class="p-[22px] text-muted-foreground">這個月還沒有備份紀錄。</p>
        <div v-else class="overflow-x-auto">
          <table class="data-table min-w-[760px]">
            <thead>
              <tr><th>日期／月份</th><th>類型</th><th class="!text-right">筆數</th><th>狀態</th><th>說明</th></tr>
            </thead>
            <tbody>
              <tr v-for="e in data.items" :key="e.id" :class="e.status === 'failed' && 'alert'">
                <td class="whitespace-nowrap font-bold">{{ periodText(e.kind, e.period) }}</td>
                <td class="whitespace-nowrap">{{ e.kind === 'daily' ? '每日備份' : '月報表' }}</td>
                <td class="text-right">{{ e.kind === 'daily' && e.row_count !== null ? e.row_count : '—' }}</td>
                <td>
                  <span :class="['inline-flex h-7 w-16 items-center justify-center rounded-full text-[12px] font-bold', e.status === 'success' ? 'bg-success text-success-foreground' : 'bg-destructive text-white']">
                    {{ e.status === 'success' ? '成功' : '失敗' }}
                  </span>
                </td>
                <td>
                  <div v-if="e.status === 'failed'" class="flex flex-wrap items-center gap-3">
                    <span class="text-destructive">{{ e.error }}</span>
                    <ActionButton kind="primary" size="sm" class="w-24" :disabled="retrying !== null" @click="retry(e.id)">
                      {{ retrying === e.id ? '備份中…' : '重新備份' }}
                    </ActionButton>
                  </div>
                  <a v-else-if="e.drive_url" :href="e.drive_url" target="_blank" rel="noopener" class="font-bold underline">在 Drive 開啟</a>
                  <span v-else class="text-muted-foreground">{{ e.file_name }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </AppPanel>
      <p class="text-[13px] text-muted-foreground">推播失敗的提醒：LINE 提醒做好後放在這裡（第 11 週）。</p>
    </div>
  </div>
</template>
