<script setup lang="ts">
// 後台・操作紀錄（設計稿 docs/設計稿/後台_操作紀錄.html、功能清單 E3）。
// 管理者所有會改資料的操作都記在這裡：誰、什麼時候、做了什麼、修改前後的值。
// 可以依日期範圍、操作人、類型查（11/26 補日期和操作人）。只能看，不能改也不能刪。
import type { AdminAuditLogs } from '#shared/types/admin'
import { auditActionText, auditChanges } from '#shared/utils/auditText'
import { todayTaipei } from '#shared/utils/slot'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '操作紀錄｜後台' })

const route = useRoute()
const query = computed(() => ({ from: route.query.from, to: route.query.to, admin_id: route.query.admin_id, action: route.query.action }))
const { data } = await useFetch<AdminAuditLogs>('/api/admin/audit-logs', { query })

// 起訖日用後端實際查的那組（起日晚於迄日時後端會對調），網址和畫面才會一致
function go(patch: Record<string, string>) {
  const next: Record<string, string> = {}
  const base = { ...route.query, ...(data.value ? { from: data.value.from, to: data.value.to } : {}) }
  for (const [k, v] of Object.entries({ ...base, ...patch })) if (typeof v === 'string' && v) next[k] = v
  return navigateTo({ query: next })
}
</script>

<template>
  <div>
    <PageHead title="操作紀錄" description="管理者所有會改資料的操作都記在這裡，只能看、不能改。">
      <div class="flex flex-wrap items-end gap-2.5">
        <input class="tool-input" type="date" aria-label="開始日期" :value="data?.from" @change="go({ from: ($event.target as HTMLInputElement).value || todayTaipei() })">
        <span class="self-center text-muted-foreground">到</span>
        <input class="tool-input" type="date" aria-label="結束日期" :value="data?.to" @change="go({ to: ($event.target as HTMLInputElement).value || todayTaipei() })">
        <select class="tool-input w-[148px]" aria-label="操作人" :value="route.query.admin_id ?? ''" @change="go({ admin_id: ($event.target as HTMLSelectElement).value })">
          <option value="">全部操作人</option>
          <option v-for="a in data?.admins ?? []" :key="a.id" :value="String(a.id)">{{ a.name }}</option>
        </select>
        <select class="tool-input w-[156px]" aria-label="類型" :value="route.query.action ?? ''" @change="go({ action: ($event.target as HTMLSelectElement).value })">
          <option value="">全部類型</option>
          <option v-for="a in data?.actions ?? []" :key="a" :value="a">{{ auditActionText(a) }}</option>
        </select>
      </div>
    </PageHead>

    <AppPanel v-if="data" body="white" class="[&>div]:p-0">
      <p v-if="!data.items.length" class="p-[22px] text-muted-foreground">這段期間沒有操作紀錄。</p>
      <div v-else class="overflow-x-auto">
        <table class="data-table">
          <thead><tr><th>時間</th><th>操作人</th><th>類型</th><th>對象</th><th>修改內容</th></tr></thead>
          <tbody>
            <tr v-for="l in data.items" :key="l.id">
              <td class="whitespace-nowrap">{{ shortDateTime(l.created_at) }}</td>
              <td class="whitespace-nowrap">{{ l.admin }}</td>
              <td><span class="inline-flex h-7 items-center whitespace-nowrap rounded-[8px] bg-field px-2.5 text-[12.5px] font-bold text-primary">{{ auditActionText(l.action) }}</span></td>
              <td>{{ l.target }}</td>
              <td>
                <ul class="grid gap-0.5 text-[13px]">
                  <li v-for="line in auditChanges(l.before, l.after)" :key="line" class="whitespace-pre-line">{{ line }}</li>
                </ul>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="data.items.length >= 500" class="border-t border-border px-[22px] py-3.5 text-[13px] text-muted-foreground">只顯示最新的 500 筆，請縮小日期範圍或加上篩選條件。</p>
    </AppPanel>
  </div>
</template>
