<script setup lang="ts">
// 後台・公告（設計稿 docs/設計稿/後台_公告.html、功能清單 D5，migration 025）。
// 左邊是所有公告：還沒結束的照首頁的順序排，可以「往前」「往後」調整（12/21 改成手動排序，跟場地照片一樣不做拖拉）；
// 已經結束的排在後面，不參加排序。每一則可以修改、刪除。右邊是新增公告的表單，按「修改」時換成修改這一則。
// 結束日必填、不能早於開始日（D5-Q1）：表單不對時直接顯示原因，「發布」不能按。
// 12/22 顯示期間精確到分：開始、結束都有日期和時間；結束是「最後顯示到哪一分鐘」，預設 23:59（整天），跟原本一樣。
// 12/22 加查詢（後台共用的查詢列）：顯示期間跟選的年月日有重疊的（預設全部）、狀態、內容或備註（模糊搜尋）。
// 公告不多，全部讀回來在畫面上篩；有篩選時先不給「往前／往後」（只看到一部分，順序調不準）。
import type { AdminAnnouncements } from '#shared/types/admin'
import {
  ANNOUNCEMENT_MAX_NOTE,
  ANNOUNCEMENT_MAX_TITLE,
  ANNOUNCEMENT_DAY_END,
  ANNOUNCEMENT_DAY_START,
  ANNOUNCEMENT_SUGGESTED_TITLE,
  announcementFormError,
  announcementRange,
  type AnnouncementField,
} from '#shared/utils/announcement'
import { matchesKeyword } from '#shared/utils/keyword'
import { parsePeriodFilter, periodOverlaps } from '#shared/utils/period'
import { todayTaipei } from '#shared/utils/slot'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '公告｜後台' })

const { data, refresh, error, status } = await useFetch<AdminAnnouncements>('/api/admin/announcements')

type Item = AdminAnnouncements['items'][number]
const STATE: Record<Item['state'], [label: string, look: string]> = {
  showing: ['顯示中', 'bg-free-bg text-free-fg'],
  upcoming: ['還沒開始', 'bg-mine-bg text-mine-fg'],
  ended: ['已結束', 'bg-off-bg text-off-fg'],
}
/** 首頁最多顯示幾則（D5） */
const HOME_LIMIT = 3

// ── 查詢（共用的 QueryBar；條件在網址上） ──
const route = useRoute()
const period = computed(() => parsePeriodFilter(route.query, todayTaipei(), { allowAll: true, defaultAll: true }))
const stateFilter = computed(() => (Object.keys(STATE) as Item['state'][]).find(k => k === route.query.state) ?? null)
const keyword = computed(() => (typeof route.query.q === 'string' ? route.query.q : ''))
const filtering = computed(() => period.value !== null || stateFilter.value !== null || keyword.value.trim() !== '')
/** 年的選單到最晚一則公告那年：年底常先發布明年的公告 */
const lastYear = computed(() => Math.max(0, ...(data.value?.items ?? []).map(a => Number(a.end_date.slice(0, 4)))))
const stateSelect = [{ key: 'state', label: '狀態', all: '全部狀態', options: (Object.keys(STATE) as Item['state'][]).map(k => ({ value: k, label: STATE[k][0] })) }]

const all = computed(() => data.value?.items ?? [])
const items = computed(() => all.value.filter(a =>
  periodOverlaps(period.value, a.start_date, a.end_date)
  && (!stateFilter.value || a.state === stateFilter.value)
  && matchesKeyword(keyword.value, a.title, a.note)))
/** 還沒結束的，照首頁順序（API 已經排好）；「第幾則」照全部的順序算，篩選後也一樣 */
const allOpen = computed(() => all.value.filter(a => a.state !== 'ended'))
const open = computed(() => items.value.filter(a => a.state !== 'ended'))
const ended = computed(() => items.value.filter(a => a.state === 'ended'))
const rank = (a: Item) => allOpen.value.findIndex(x => x.id === a.id)

/** 「2026/11/08 09:15」 */
const when = (date: string, time: string) => `${date.replaceAll('-', '/')} ${time}`

type ApiError = { data?: { data?: { code?: string, field?: string } } }
const FIELD_TEXT: Record<string, string> = {
  title: '請填內容。',
  note: `備註最多 ${ANNOUNCEMENT_MAX_NOTE} 字。`,
  start_date: '請填開始日。',
  start_time: '請填開始時間。',
  end_date: '結束不能早於開始。',
  end_time: '結束不能早於開始。',
  position: '已經在最前面或最後面了，請重新整理。',
}
function explain(e: unknown): string {
  const d = (e as ApiError).data?.data
  switch (d?.code) {
    case 'VALIDATION_FAILED': return FIELD_TEXT[d.field ?? ''] ?? '欄位格式不對，請檢查後再送出。'
    case 'NOT_FOUND': return '找不到這則公告，可能已經被別人刪掉了，請重新整理。'
    case 'INVALID_STATE': return '這則公告已經結束了，不能調整順序。'
    case 'FORBIDDEN': return '只有管理者可以操作。'
    default: return '儲存失敗，請稍後再試一次。'
  }
}

/** 同一時間只做一個動作：送出中其他按鈕都不能按 */
const busy = ref(false)
const listMessage = ref<{ tone: 'info' | 'error', text: string } | null>(null)
const formMessage = ref<{ tone: 'info' | 'error', text: string } | null>(null)

// ── 新增、修改的表單 ──
const editing = ref<Item | null>(null)
const emptyForm = () => ({ title: '', note: '', start_date: todayTaipei(), start_time: ANNOUNCEMENT_DAY_START, end_date: '', end_time: ANNOUNCEMENT_DAY_END })
const form = reactive(emptyForm())
/** 動過的欄位才顯示錯誤；內容打了字之後，日期的錯誤也一起顯示（不然一打開就看到紅字） */
const touched = reactive(new Set<AnnouncementField>())
const formError = computed(() => announcementFormError(form))
function fieldError(field: AnnouncementField): string | undefined {
  const err = formError.value
  if (err?.field !== field) return undefined
  const show = touched.has(field) || (field !== 'title' && form.title.trim() !== '')
  return show ? err.message : undefined
}

function resetForm() {
  editing.value = null
  Object.assign(form, emptyForm())
  touched.clear()
}
// 手機、平板的表單在列表下面，按「修改」後捲過去
const formPanel = useTemplateRef<HTMLElement>('formPanel')
function startEdit(a: Item) {
  editing.value = a
  Object.assign(form, { title: a.title, note: a.note, start_date: a.start_date, start_time: a.start_time, end_date: a.end_date, end_time: a.end_time })
  touched.clear()
  formMessage.value = null
  revealPanel(formPanel.value, '(min-width: 80rem)')
}

async function submit() {
  if (formError.value || busy.value) return
  const target = editing.value
  busy.value = true
  formMessage.value = null
  listMessage.value = null
  const body = { title: form.title.trim(), note: form.note.trim(), start_date: form.start_date, start_time: form.start_time, end_date: form.end_date, end_time: form.end_time }
  try {
    if (target) {
      const r = await $fetch<{ changed: boolean }>(`/api/admin/announcements/${target.id}`, { method: 'PATCH', body })
      formMessage.value = { tone: 'info', text: r.changed ? '已儲存，首頁馬上會顯示新的內容。' : '沒有改到任何欄位。' }
    }
    else {
      await $fetch('/api/admin/announcements', { method: 'POST', body })
      formMessage.value = { tone: 'info', text: '已發布，排在最前面。顯示期間內就會出現在首頁。' }
    }
    resetForm()
    await refresh()
  }
  catch (e) {
    formMessage.value = { tone: 'error', text: explain(e) }
  }
  finally {
    busy.value = false
  }
}

/** 現在幾點（每分鐘更新）：開始、結束到分，預覽也照分鐘算 */
const now = ref(Date.now())
let clock: ReturnType<typeof setInterval> | undefined
onMounted(() => { clock = setInterval(() => { now.value = Date.now() }, 60e3) })
onBeforeUnmount(() => clearInterval(clock))
/** 現在首頁的跑馬燈會怎麼顯示：照順序取顯示中的前 3 則；正在新增的排在最前面，正在修改的換成表單上的內容。跟查詢條件無關，照全部的公告算 */
const preview = computed(() => {
  const title = form.title.trim()
  // 結束還沒填的，先當作一直顯示；日期、時間不對的（例如年份打成 6 位數）算不出來，先不放進預覽
  const filled = { ...form, end_date: form.end_date || '9999-12-31', end_time: form.end_time || ANNOUNCEMENT_DAY_END }
  const range = announcementFormError({ ...filled, title: '預覽', note: '' }) ? null : announcementRange(filled)
  const inPeriod = !!range && Date.parse(range.starts_at) <= now.value && now.value < Date.parse(range.ends_at)
  let list: string[]
  if (editing.value) {
    const id = editing.value.id
    list = allOpen.value
      .filter(a => (a.id === id ? inPeriod : a.state === 'showing'))
      .map(a => (a.id === id ? title : a.title))
    // 修改已經結束的公告、改到今天又顯示：它會排在還沒結束的公告前面還是後面，要看原本的順序，預覽先放最後
    if (editing.value.state === 'ended' && inPeriod) list.push(title)
  }
  else {
    list = [...(inPeriod ? [title] : []), ...allOpen.value.filter(a => a.state === 'showing').map(a => a.title)]
  }
  return list.filter(Boolean).slice(0, HOME_LIMIT).join('　｜　')
})

// ── 調整順序 ──
async function move(a: Item, direction: 'forward' | 'backward') {
  if (busy.value) return
  busy.value = true
  listMessage.value = null
  try {
    await $fetch(`/api/admin/announcements/${a.id}/move`, { method: 'POST', body: { direction } })
  }
  catch (e) {
    listMessage.value = { tone: 'error', text: explain(e) }
  }
  finally {
    // 失敗時也重新讀：多半是別人剛改過順序或刪掉了
    await refresh()
    busy.value = false
  }
}

// ── 刪除 ──
const deleting = ref<Item | null>(null)
const deleteOpen = computed({
  get: () => deleting.value !== null,
  set: (v) => { if (!v) deleting.value = null },
})
async function confirmDelete() {
  const target = deleting.value
  if (!target || busy.value) return
  busy.value = true
  listMessage.value = null
  try {
    await $fetch(`/api/admin/announcements/${target.id}`, { method: 'DELETE' })
    if (editing.value?.id === target.id) resetForm()
    listMessage.value = { tone: 'info', text: `已刪除「${target.title}」，首頁馬上看不到了。` }
  }
  catch (e) {
    listMessage.value = { tone: 'error', text: explain(e) }
  }
  finally {
    deleting.value = null
    await refresh()
    busy.value = false
  }
}
</script>

<template>
  <div>
    <PageHead title="公告" description="顯示在首頁的跑馬燈，照這裡的順序最多顯示 3 則。">
      <QueryBar :period="{ value: period, allowAll: true, lastYear }" :selects="stateSelect" :search="{ placeholder: '內容或備註' }" />
    </PageHead>

    <!-- 兩個面板一樣高、上緣對齊（12/22 使用者：原本各自依內容決定高度，看起來有高低差） -->
    <LoadFailed v-if="error" what="公告" :error="error" :busy="status === 'pending'" @retry="refresh()" />
    <div v-if="data" class="grid items-stretch gap-6 xl:grid-cols-[1fr_420px]">
      <AppPanel title="公告列表">
        <div class="grid gap-3">
          <NoticeBox v-if="listMessage" :tone="listMessage.tone">{{ listMessage.text }}</NoticeBox>
          <p v-if="!all.length" class="text-[15px] text-muted-foreground">還沒有公告。</p>
          <p v-else-if="!items.length" class="text-[15px] text-muted-foreground">找不到符合條件的公告。</p>
          <NoticeBox v-if="filtering && open.length" tone="info">
            正在篩選，先不能調整順序。
            <button type="button" class="inline-flex min-h-11 cursor-pointer items-center font-bold text-primary underline" @click="navigateTo({ query: {} })">清除查詢條件</button>
          </NoticeBox>

          <ol v-if="open.length" class="grid gap-3" aria-label="還沒結束的公告，照首頁的順序">
            <li
              v-for="a in open"
              :key="a.id"
              :class="['grid gap-3 rounded-lg border bg-card px-[18px] py-4 sm:grid-cols-[auto_1fr_auto]', editing?.id === a.id ? 'border-primary' : 'border-border']"
              data-testid="announcement-item"
            >
              <span class="text-[14px] font-bold text-muted-foreground sm:pt-0.5">第 {{ rank(a) + 1 }} 則</span>
              <div class="min-w-0">
                <h3 class="text-[18px] font-bold break-words">{{ a.title }}</h3>
                <p v-if="a.note" class="mt-1 text-[15.5px] break-words">{{ a.note }}</p>
                <p class="mt-1 text-[14px] text-muted-foreground">顯示期間 {{ when(a.start_date, a.start_time) }}–{{ when(a.end_date, a.end_time) }}</p>
              </div>
              <span :class="['inline-flex h-8 w-24 items-center justify-center justify-self-start rounded-full text-[13px] font-bold sm:justify-self-end', STATE[a.state][1]]">{{ STATE[a.state][0] }}</span>
              <div class="flex flex-wrap gap-2 sm:col-span-3 sm:justify-end">
                <!-- 第一則沒有「往前」、最後一則沒有「往後」；沒有的位置留空，按鈕不會跟著跳。篩選中不能調順序 -->
                <template v-if="!filtering">
                  <span class="w-16">
                    <ActionButton v-if="rank(a) > 0" kind="ghost" size="sm" class="w-16" :disabled="busy" :aria-label="`把「${a.title}」往前移`" @click="move(a, 'forward')">往前</ActionButton>
                  </span>
                  <span class="w-16">
                    <ActionButton v-if="rank(a) < allOpen.length - 1" kind="ghost" size="sm" class="w-16" :disabled="busy" :aria-label="`把「${a.title}」往後移`" @click="move(a, 'backward')">往後</ActionButton>
                  </span>
                </template>
                <ActionButton kind="ghost" size="sm" class="w-16" :disabled="busy" :aria-label="`修改「${a.title}」`" @click="startEdit(a)">修改</ActionButton>
                <ActionButton kind="danger" size="sm" class="w-16" :disabled="busy" :aria-label="`刪除「${a.title}」`" @click="deleting = a">刪除</ActionButton>
              </div>
            </li>
          </ol>

          <template v-if="ended.length">
            <!-- 前面沒有東西時不多空一段，才跟右邊的第一個欄位對齊 -->
            <h3 class="mt-2 text-[15px] font-bold text-muted-foreground first:mt-0">已結束（不會出現在首頁）</h3>
            <ul class="grid gap-3">
              <li
                v-for="a in ended"
                :key="a.id"
                :class="['grid gap-3 rounded-lg border bg-card px-[18px] py-4 sm:grid-cols-[1fr_auto]', editing?.id === a.id ? 'border-primary' : 'border-border opacity-70']"
                data-testid="announcement-item"
              >
                <div class="min-w-0">
                  <h3 class="text-[18px] font-bold break-words">{{ a.title }}</h3>
                  <p v-if="a.note" class="mt-1 text-[15.5px] break-words">{{ a.note }}</p>
                  <p class="mt-1 text-[14px] text-muted-foreground">顯示期間 {{ when(a.start_date, a.start_time) }}–{{ when(a.end_date, a.end_time) }}</p>
                </div>
                <span :class="['inline-flex h-8 w-24 items-center justify-center justify-self-start rounded-full text-[13px] font-bold sm:justify-self-end', STATE[a.state][1]]">{{ STATE[a.state][0] }}</span>
                <div class="flex flex-wrap gap-2 sm:col-span-2 sm:justify-end">
                  <ActionButton kind="ghost" size="sm" class="w-16" :disabled="busy" :aria-label="`修改「${a.title}」`" @click="startEdit(a)">修改</ActionButton>
                  <ActionButton kind="danger" size="sm" class="w-16" :disabled="busy" :aria-label="`刪除「${a.title}」`" @click="deleting = a">刪除</ActionButton>
                </div>
              </li>
            </ul>
          </template>
        </div>
      </AppPanel>

      <div ref="formPanel" tabindex="-1" class="grid min-w-0 scroll-mt-4 outline-none">
      <AppPanel :title="editing ? '修改公告' : '新增公告'">
        <form class="grid gap-4" novalidate @submit.prevent="submit">
          <NoticeBox v-if="formMessage" :tone="formMessage.tone">{{ formMessage.text }}</NoticeBox>
          <FormField
            label="內容"
            for="ann-title"
            :error="fieldError('title')"
            :hint="`跑馬燈一行顯示，建議 ${ANNOUNCEMENT_SUGGESTED_TITLE} 字以內（最多 ${ANNOUNCEMENT_MAX_TITLE} 字）。現在 ${form.title.trim().length} 字。`"
          >
            <TextInput id="ann-title" v-model="form.title" :invalid="!!fieldError('title')" :maxlength="ANNOUNCEMENT_MAX_TITLE" @blur="touched.add('title')" />
          </FormField>
          <FormField label="備註（選填，只有後台看得到）" for="ann-note" :error="fieldError('note')">
            <textarea id="ann-note" v-model="form.note" rows="2" class="tool-input min-h-16 py-2.5" :maxlength="ANNOUNCEMENT_MAX_NOTE" />
          </FormField>
          <!-- 日期和時間（到分），開始、結束上下各一列（表單窄，並排放不下）。結束是最後顯示的那一分鐘，預設 23:59＝結束日整天都還在 -->
          <div class="grid gap-4">
            <FormField label="開始日" for="ann-start" :error="fieldError('start_date') ?? fieldError('start_time')">
              <div class="flex flex-wrap gap-2">
                <input id="ann-start" v-model="form.start_date" class="tool-input min-w-[170px] flex-1" type="date" :aria-invalid="!!fieldError('start_date') || undefined" @change="touched.add('start_date')">
                <input v-model="form.start_time" class="tool-input w-[156px]" type="time" step="60" aria-label="開始時間" :aria-invalid="!!fieldError('start_time') || undefined" @change="touched.add('start_time')">
              </div>
            </FormField>
            <FormField label="結束日（必填）" for="ann-end" hint="顯示到這一分鐘為止" :error="fieldError('end_date') ?? fieldError('end_time')">
              <div class="flex flex-wrap gap-2">
                <input id="ann-end" v-model="form.end_date" class="tool-input min-w-[170px] flex-1" type="date" :min="form.start_date" :aria-invalid="!!fieldError('end_date') || undefined" @change="touched.add('end_date')" @blur="touched.add('end_date')">
                <input v-model="form.end_time" class="tool-input w-[156px]" type="time" step="60" aria-label="結束時間" :aria-invalid="!!fieldError('end_time') || undefined" @change="touched.add('end_time')">
              </div>
            </FormField>
          </div>
          <div class="grid gap-1.5">
            <p class="text-[13px] font-bold">首頁預覽（現在）</p>
            <div class="flex h-11 items-center gap-3 overflow-hidden rounded-md bg-navy px-3 whitespace-nowrap text-white">
              <span class="rounded-sm bg-volt px-2.5 py-0.5 text-[13px] font-semibold text-volt-foreground">場館快訊</span>
              <span class="truncate">{{ preview || '現在首頁沒有公告' }}</span>
            </div>
          </div>
          <NoticeBox tone="warn">公告不會自動暫停開放，記得到「場地設定」設定暫停的時段。</NoticeBox>
          <div class="flex justify-end gap-2.5">
            <ActionButton v-if="editing" kind="ghost" :disabled="busy" @click="resetForm">取消修改</ActionButton>
            <ActionButton kind="primary" type="submit" :disabled="busy || formError !== null">{{ editing ? '儲存' : '發布' }}</ActionButton>
          </div>
        </form>
      </AppPanel>
      </div>
    </div>

    <ConfirmDialog v-model:open="deleteOpen" title="刪除公告" confirm-text="確定刪除" danger :busy="busy" @confirm="confirmDelete">
      <p>確定要刪除「{{ deleting?.title }}」嗎？刪除後首頁馬上看不到，不能還原。</p>
    </ConfirmDialog>
  </div>
</template>
