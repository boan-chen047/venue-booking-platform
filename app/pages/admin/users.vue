<script setup lang="ts">
// 後台・會員管理（設計稿 docs/設計稿/後台_會員管理.html、功能清單 D4）。
// 左邊是會員列表（姓名、電話遮罩），點一位在右邊看完整資料。看哪一位、查詢條件都記在網址上。
// 查詢用後台共用的查詢列（12/22）：加入日期（預設全部）、狀態、姓名或電話。
// 會員資料下面是預約、付款、退款明細（12/23，MemberRecords）。
// 右邊可以停權（要填原因）、解除停權、提前解除禁約（12/21，D4）；兩種禁約都能提前解除，解除時未付款次數歸零。
import type { AdminUserDetail, AdminUserState, AdminUsers } from '#shared/types/admin'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '會員管理｜後台' })

const route = useRoute()
const { data, refresh: refreshList, error, status } = await useFetch<AdminUsers>('/api/admin/users', {
  query: computed(() => ({ y: route.query.y, m: route.query.m, d: route.query.d, state: route.query.state, q: route.query.q })),
})

const selectedId = computed(() => (typeof route.query.id === 'string' && /^\d+$/.test(route.query.id) ? route.query.id : null))
// 沒有選人的時候不查
// 找不到這個人（網址帶舊的編號）當成沒選；其他錯誤留著，右邊才說得出是讀取失敗
const { data: detail, refresh: refreshDetail, error: detailError, status: detailStatus } = await useAsyncData<AdminUserDetail | null>(
  'admin-user-detail',
  () => (selectedId.value ? useRequestFetch()<AdminUserDetail>(`/api/admin/users/${selectedId.value}`).catch((e) => { if (e?.statusCode === 404) return null; throw e }) : Promise.resolve(null)),
  { watch: [selectedId] },
)

// 手機、平板的會員資料在列表下面：按「查看」、資料讀到（或讀取失敗）後捲過去
const detailEl = useTemplateRef<HTMLElement>('detailEl')
const showDetail = () => revealPanel(detailEl.value, '(min-width: 80rem)')
let picked = false
async function pick(id: number) {
  if (String(id) === selectedId.value) return showDetail()
  picked = true
  await navigateTo({ query: { ...route.query, id: String(id) } })
}
watch(detailStatus, (s) => {
  if (!picked || (s !== 'success' && s !== 'error')) return
  picked = false
  showDetail()
}, { flush: 'post' })

const STATE: Record<AdminUserState, [label: string, look: string]> = {
  normal: ['正常', 'bg-off-bg text-off-fg'],
  suspended: ['停權中', 'bg-error-container text-error-foreground'],
  banned: ['禁約中', 'bg-hold-bg text-hold-fg'],
  deleting: ['刪除申請中', 'bg-warn-bg text-warn-fg'],
  deleted: ['已刪除', 'bg-off-bg text-off-fg'],
}
const UNPAID_LIMIT = 3
// 查詢列（共用的 QueryBar，12/22）：加入日期（預設全部）、狀態、姓名或電話（模糊搜尋）
const stateSelect = [{ key: 'state', label: '狀態', all: '全部狀態', options: (Object.keys(STATE) as AdminUserState[]).map(k => ({ value: k, label: STATE[k][0] })) }]

const info = computed(() => {
  const u = detail.value
  if (!u) return []
  const left = UNPAID_LIMIT - u.unpaid_count
  return [
    { label: '電話', value: u.phone || '—' },
    { label: '加入日期', value: dateText(u.joined_at) },
    { label: '預約次數', value: `${u.booking_count} 次` },
    { label: '本月未付款', value: u.unpaid_count ? `${u.unpaid_count} 次${left > 0 ? `（再 ${left} 次會自動禁約 1 個月）` : ''}` : '0 次' },
    ...(u.banned_until ? [{ label: '禁約到', value: dateTimeText(u.banned_until) }, { label: '禁約原因', value: u.ban_reason === 'cancel_limit' ? '一天內取消太多次' : '未付款累計 3 次' }] : []),
    ...(u.state === 'deleting' && u.deletion_date ? [{ label: '預定刪除', value: dateText(u.deletion_date) }] : []),
    ...(u.state === 'deleted' && u.deletion_date ? [{ label: '刪除日期', value: dateText(u.deletion_date) }] : []),
    { label: 'LINE 提醒', value: u.is_line_friend ? '已加入官方帳號' : '還沒加入' },
  ]
})

// ── 停權、解除停權、提前解除禁約 ──
const suspending = ref(false) // 按了「停權」，正在填原因
const reason = ref('')
const busy = ref(false)
const failure = ref('')
const liftOpen = ref(false)
// 換人時把填到一半的、開著的確認視窗都收起來，不會做到別人身上（12/23 專案檢查）。
// 換網址到新的資料讀回來之間，畫面還是上一位，這時打開的也要收，所以兩個都看
watch([selectedId, () => detail.value?.id], () => {
  suspending.value = false
  reason.value = ''
  liftOpen.value = false
})
watch(selectedId, () => { failure.value = '' })

const FAILURE: Record<string, string> = {
  CANNOT_SUSPEND_ADMIN: '不能停權管理者。',
  INVALID_STATE: '這位會員的狀態已經改變，請重新整理後再看一次。',
  VALIDATION_FAILED: '請填停權原因（最多 200 字）。',
  NOT_FOUND: '找不到這位會員，可能已經刪除帳號。',
}

async function act(path: 'suspend' | 'unsuspend' | 'lift-ban', body?: Record<string, unknown>) {
  if (busy.value || !detail.value) return
  // 等回應的時候可能換到另一位：不收另一位填到一半的，沒成功時說清楚是誰
  const { id, name } = detail.value
  const stillHere = () => detail.value?.id === id
  busy.value = true
  failure.value = ''
  try {
    await $fetch(`/api/admin/users/${id}/${path}`, { method: 'POST', body })
    if (stillHere()) {
      suspending.value = false
      reason.value = ''
      liftOpen.value = false
    }
    await Promise.all([refreshDetail(), refreshList()])
  }
  catch (e) {
    const code = (e as { data?: { data?: { code?: string } } }).data?.data?.code ?? ''
    failure.value = `${stillHere() ? '' : `剛才對${name}的操作沒有成功：`}${FAILURE[code] ?? '沒有成功，請稍後再試一次。'}`
    if (stillHere()) liftOpen.value = false
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <div>
    <PageHead title="會員管理" description="查詢顧客，查看預約、付款、退款和未付款次數，也可以停權、解除禁約。">
      <QueryBar :period="{ value: data?.period, allowAll: true }" :selects="stateSelect" :search="{ placeholder: '姓名或電話' }" />
    </PageHead>

    <LoadFailed v-if="error" what="會員" :error="error" :busy="status === 'pending'" @retry="refreshList()" />
    <div v-if="data" class="grid items-start gap-6 xl:grid-cols-[1fr_380px]">
      <AppPanel body="white" class="[&>div]:p-0">
        <p v-if="!data.items.length" class="p-[22px] text-muted-foreground">找不到符合的會員。</p>
        <div v-else class="overflow-x-auto">
          <!-- 手機放不下五欄：電話、未付款次數改寫在姓名下面，「查看」不用往右滑就看得到（12/22） -->
          <table class="data-table max-sm:[&_td]:px-2 max-sm:[&_th]:px-2">
            <thead><tr><th>姓名</th><th class="max-sm:hidden">電話</th><th class="max-sm:hidden">本月未付款</th><th>狀態</th><th /></tr></thead>
            <tbody>
              <tr v-for="u in data.items" :key="u.id" :class="String(u.id) === selectedId && '[&>td]:bg-field'">
                <td class="whitespace-nowrap">
                  <b v-if="u.name">{{ u.name }}</b>
                  <span v-else class="text-muted-foreground">已刪除帳號</span>
                  <small v-if="u.role === 'admin'" class="ml-1.5 rounded-[6px] bg-field px-1.5 py-0.5 font-bold text-primary max-sm:ml-0 max-sm:block max-sm:w-fit">管理者</small>
                  <small v-if="u.phone" class="block text-muted-foreground sm:hidden">{{ u.phone }}</small>
                  <small v-if="u.unpaid_count && u.state !== 'deleted'" class="block text-destructive sm:hidden">本月未付款 {{ u.unpaid_count }} 次</small>
                </td>
                <td class="whitespace-nowrap max-sm:hidden">{{ u.phone || '—' }}</td>
                <td class="max-sm:hidden">
                  <!-- 三個點：紅的是這個月沒付款的次數 -->
                  <span v-if="u.state !== 'deleted'" class="inline-flex gap-1" :aria-label="`${u.unpaid_count} 次`">
                    <i v-for="n in UNPAID_LIMIT" :key="n" :class="['size-3 rounded-full', n <= u.unpaid_count ? 'bg-destructive' : 'bg-surface-highest']" />
                  </span>
                  <span v-else>—</span>
                </td>
                <td>
                  <span :class="['inline-flex h-7 w-24 items-center justify-center rounded-full text-[12px] font-bold whitespace-nowrap max-sm:w-20', STATE[u.state][1]]">{{ STATE[u.state][0] }}</span>
                  <small v-if="u.deletion_date" class="block text-muted-foreground">{{ dateText(u.deletion_date) }}{{ u.state === 'deleting' ? ' 刪除' : '' }}</small>
                </td>
                <td class="text-right"><ActionButton kind="ghost" size="sm" class="w-[72px]" @click="pick(u.id)">查看</ActionButton></td>
              </tr>
            </tbody>
          </table>
        </div>
      </AppPanel>

      <div ref="detailEl" tabindex="-1" class="min-w-0 scroll-mt-4 outline-none">
      <AppPanel v-if="detail" :title="detail.name || '已刪除帳號'">
        <template #actions>
          <span :class="['inline-flex h-7 w-24 items-center justify-center rounded-full text-[12px] font-bold', STATE[detail.state][1]]">{{ STATE[detail.state][0] }}</span>
        </template>
        <div class="grid gap-4">
          <InfoList :items="info" />
          <NoticeBox v-if="detail.deletion_on_hold" tone="error">
            <b>刪除申請中，還有退款沒完成</b><br>個資先不清空，退款完成後隔天的排程才會清空。
          </NoticeBox>
          <NoticeBox v-if="detail.suspended_at" tone="error" data-testid="suspend-notice">
            <b>{{ dateText(detail.suspended_at) }} 停權</b><br>{{ detail.suspend_reason }}
            <template v-if="detail.suspended_by"><br><small>操作人：管理者 {{ detail.suspended_by }}</small></template>
          </NoticeBox>
          <NoticeBox v-if="failure" tone="error">{{ failure }}</NoticeBox>

          <ActionButton v-if="detail.suspended_at" kind="primary" size="wide" :disabled="busy" @click="act('unsuspend')">解除停權</ActionButton>
          <template v-else-if="detail.role !== 'admin' && detail.state !== 'deleted'">
            <form v-if="suspending" class="grid gap-3" @submit.prevent="act('suspend', { reason })">
              <FormField label="停權原因（必填）" for="suspend-reason" hint="停權只是不能新增預約，已付款的預約照常保留。沒有期限，要手動解除。">
                <textarea id="suspend-reason" v-model="reason" class="tool-input !h-24 w-full resize-y py-2.5 font-medium" maxlength="200" />
              </FormField>
              <div class="flex gap-2.5">
                <ActionButton kind="ghost" class="flex-1" :disabled="busy" @click="suspending = false">取消</ActionButton>
                <ActionButton kind="danger" type="submit" class="flex-1" :disabled="busy || !reason.trim()">確認停權</ActionButton>
              </div>
            </form>
            <ActionButton v-else kind="danger" size="wide" @click="suspending = true">停權</ActionButton>
          </template>
          <ActionButton v-if="detail.banned_until" kind="ghost" size="wide" :disabled="busy" @click="liftOpen = true">提前解除禁約</ActionButton>
        </div>
        <ConfirmDialog v-model:open="liftOpen" title="提前解除禁約" confirm-text="確定解除" :busy="busy" @confirm="act('lift-ban')">
          <p>解除後，{{ detail.name }}馬上可以預約，本月的未付款次數歸零。</p>
        </ConfirmDialog>
      </AppPanel>
      <LoadFailed v-else-if="detailError" what="這位會員的資料" :error="detailError" :busy="detailStatus === 'pending'" @retry="refreshDetail()" />
      <AppPanel v-else body="white">
        <p class="text-muted-foreground">在列表按「查看」，這裡會顯示那位會員的完整資料。</p>
      </AppPanel>
      <!-- key：換一位會員就回到第一個分頁、收起來 -->
      <MemberRecords v-if="detail" :key="detail.id" :records="detail.records" class="mt-6" />
      </div>
    </div>
  </div>
</template>
