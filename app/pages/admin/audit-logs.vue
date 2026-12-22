<script setup lang="ts">
// 後台・操作紀錄（設計稿 docs/設計稿/後台_操作紀錄.html、功能清單 E3）。
// 管理者所有會改資料的操作都記在這裡：誰、什麼時候、做了什麼、修改前後的值。
// 可以依日期、操作人、類型查（11/26 補日期和操作人）。只能看，不能改也不能刪。
// 12/22 改用後台共用的查詢列：年月日（原本是起訖日期）、操作人、類型、關鍵字（對象或修改內容，模糊搜尋）。
import type { AdminAuditLogs } from '#shared/types/admin'
import { auditActionText, auditChanges } from '#shared/utils/auditText'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '操作紀錄｜後台' })

const route = useRoute()
const query = computed(() => ({ y: route.query.y, m: route.query.m, d: route.query.d, admin_id: route.query.admin_id, action: route.query.action, q: route.query.q }))
const { data, refresh, error, status } = await useFetch<AdminAuditLogs>('/api/admin/audit-logs', { query })

// 查詢列（共用的 QueryBar）：操作人、類型的選項後端給（已卸任但有紀錄的管理者也列）
const selects = computed(() => [
  { key: 'admin_id', label: '操作人', all: '全部操作人', width: 'w-[148px]', options: (data.value?.admins ?? []).map(a => ({ value: String(a.id), label: a.name })) },
  { key: 'action', label: '類型', all: '全部類型', width: 'w-[156px]', options: (data.value?.actions ?? []).map(a => ({ value: a, label: auditActionText(a) })) },
])

// 開發模式相反，預設只列測試帳號的（server/api/admin/audit-logs.get.ts）
const testNote = import.meta.dev ? '開發模式預設只列測試帳號的操作。' : '測試帳號的操作預設不列，要看請在「操作人」選它。'
</script>

<template>
  <div>
    <PageHead title="操作紀錄" :description="`管理者所有會改資料的操作都記在這裡，只能看、不能改。${testNote}`">
      <QueryBar :period="{ value: data?.period }" :selects="selects" :search="{ placeholder: '對象或修改內容' }" />
    </PageHead>

    <LoadFailed v-if="error" what="操作紀錄" :error="error" :busy="status === 'pending'" @retry="refresh()" />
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
      <p v-if="data.truncated" class="border-t border-border px-[22px] py-3.5 text-[13px] text-muted-foreground">這段期間超過 500 筆，只查最新的 500 筆；要找更早的，請縮小日期範圍，或選操作人、類型。</p>
    </AppPanel>
  </div>
</template>
