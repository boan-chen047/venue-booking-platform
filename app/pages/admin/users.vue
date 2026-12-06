<script setup lang="ts">
// 後台・會員管理（設計稿 docs/設計稿/後台_會員管理.html、功能清單 D4）。
// 左邊是會員列表（姓名、電話遮罩），點一位在右邊看完整資料。看哪一位、搜尋的字都記在網址上。
// 這一版只能看：停權、解除停權、提前解除禁約的後端還沒做。
import type { AdminUserDetail, AdminUserState, AdminUsers } from '#shared/types/admin'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '會員管理｜後台' })

const route = useRoute()
const { data } = await useFetch<AdminUsers>('/api/admin/users', { query: computed(() => ({ q: route.query.q })) })

const selectedId = computed(() => (typeof route.query.id === 'string' && /^\d+$/.test(route.query.id) ? route.query.id : null))
// 沒有選人的時候不查
const { data: detail } = await useAsyncData<AdminUserDetail | null>(
  'admin-user-detail',
  () => (selectedId.value ? useRequestFetch()<AdminUserDetail>(`/api/admin/users/${selectedId.value}`).catch(() => null) : Promise.resolve(null)),
  { watch: [selectedId] },
)

const keyword = ref(typeof route.query.q === 'string' ? route.query.q : '')
const search = () => navigateTo({ query: keyword.value.trim() ? { q: keyword.value.trim() } : {} })
const pick = (id: number) => navigateTo({ query: { ...route.query, id: String(id) } })

const STATE: Record<AdminUserState, [label: string, look: string]> = {
  normal: ['正常', 'bg-off-bg text-off-fg'],
  suspended: ['停權中', 'bg-error-container text-error-foreground'],
  banned: ['禁約中', 'bg-hold-bg text-hold-fg'],
  deleting: ['刪除申請中', 'bg-warn-bg text-warn-fg'],
  deleted: ['已刪除', 'bg-off-bg text-off-fg'],
}
const UNPAID_LIMIT = 3

const info = computed(() => {
  const u = detail.value
  if (!u) return []
  const left = UNPAID_LIMIT - u.unpaid_count
  return [
    { label: '電話', value: u.phone || '—' },
    { label: '加入日期', value: dateText(u.joined_at) },
    { label: '預約次數', value: `${u.booking_count} 次` },
    { label: '本月未付款', value: u.unpaid_count ? `${u.unpaid_count} 次${left > 0 ? `（再 ${left} 次會自動禁約 1 個月）` : ''}` : '0 次' },
    ...(u.banned_until ? [{ label: '禁約到', value: dateTimeText(u.banned_until) }] : []),
    { label: 'LINE 提醒', value: u.is_line_friend ? '已加入官方帳號' : '還沒加入' },
  ]
})
</script>

<template>
  <div>
    <PageHead title="會員管理" description="查詢顧客，查看停權、禁約和未付款次數。">
      <form class="flex flex-wrap items-end gap-2.5" role="search" @submit.prevent="search">
        <input v-model="keyword" class="tool-input w-[220px] font-medium" type="search" aria-label="姓名或電話" placeholder="姓名或電話">
        <ActionButton kind="ghost" type="submit" class="h-11 w-[72px]">搜尋</ActionButton>
      </form>
    </PageHead>

    <div v-if="data" class="grid items-start gap-6 xl:grid-cols-[1fr_380px]">
      <AppPanel body="white" class="[&>div]:p-0">
        <p v-if="!data.items.length" class="p-[22px] text-muted-foreground">找不到符合的會員。</p>
        <div v-else class="overflow-x-auto">
          <table class="data-table">
            <thead><tr><th>姓名</th><th>電話</th><th>本月未付款</th><th>狀態</th><th /></tr></thead>
            <tbody>
              <tr v-for="u in data.items" :key="u.id" :class="String(u.id) === selectedId && '[&>td]:bg-field'">
                <td>
                  <b v-if="u.name">{{ u.name }}</b>
                  <span v-else class="text-muted-foreground">已刪除帳號</span>
                  <small v-if="u.role === 'admin'" class="ml-1.5 rounded-[6px] bg-field px-1.5 py-0.5 font-bold text-primary">管理者</small>
                </td>
                <td class="whitespace-nowrap">{{ u.phone || '—' }}</td>
                <td>
                  <!-- 三個點：紅的是這個月沒付款的次數 -->
                  <span v-if="u.state !== 'deleted'" class="inline-flex gap-1" :aria-label="`${u.unpaid_count} 次`">
                    <i v-for="n in UNPAID_LIMIT" :key="n" :class="['size-3 rounded-full', n <= u.unpaid_count ? 'bg-destructive' : 'bg-surface-highest']" />
                  </span>
                  <span v-else>—</span>
                </td>
                <td>
                  <span :class="['inline-flex h-7 w-24 items-center justify-center rounded-full text-[12px] font-bold whitespace-nowrap', STATE[u.state][1]]">{{ STATE[u.state][0] }}</span>
                  <small v-if="u.deletion_date" class="block text-muted-foreground">{{ dateText(u.deletion_date) }}{{ u.state === 'deleting' ? ' 刪除' : '' }}</small>
                </td>
                <td class="text-right"><ActionButton kind="ghost" size="sm" class="w-[72px]" @click="pick(u.id)">查看</ActionButton></td>
              </tr>
            </tbody>
          </table>
        </div>
      </AppPanel>

      <AppPanel v-if="detail" :title="detail.name || '已刪除帳號'">
        <template #actions>
          <span :class="['inline-flex h-7 w-24 items-center justify-center rounded-full text-[12px] font-bold', STATE[detail.state][1]]">{{ STATE[detail.state][0] }}</span>
        </template>
        <div class="grid gap-4">
          <InfoList :items="info" />
          <NoticeBox v-if="detail.suspended_at" tone="error">
            <b>{{ dateText(detail.suspended_at) }} 停權</b><br>{{ detail.suspend_reason }}
          </NoticeBox>
          <ComingSoon>停權、解除停權和提前解除禁約還在製作中。</ComingSoon>
          <ActionButton v-if="detail.suspended_at" kind="primary" size="wide" disabled>解除停權</ActionButton>
          <ActionButton v-else-if="detail.role !== 'admin' && detail.state !== 'deleted'" kind="danger" size="wide" disabled>停權</ActionButton>
          <ActionButton v-if="detail.banned_until" kind="ghost" size="wide" disabled>提前解除禁約</ActionButton>
        </div>
      </AppPanel>
      <AppPanel v-else body="white">
        <p class="text-muted-foreground">在左邊按「查看」，這裡會顯示那位會員的完整資料。</p>
      </AppPanel>
    </div>
  </div>
</template>
