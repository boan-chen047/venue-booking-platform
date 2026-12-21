<script setup lang="ts">
// 後台・公告（設計稿 docs/設計稿/後台_公告.html、功能清單 D5，migration 025）。
// 左邊是所有公告：還沒結束的照首頁的順序排，可以「往前」「往後」調整（12/21 改成手動排序，跟場地照片一樣不做拖拉）；
// 已經結束的排在後面，不參加排序。每一則可以修改、刪除。右邊是新增公告的表單，按「修改」時換成修改這一則。
// 結束日必填、不能早於開始日（D5-Q1）：表單不對時直接顯示原因，「發布」不能按。
import type { AdminAnnouncements } from '#shared/types/admin'
import {
  ANNOUNCEMENT_MAX_NOTE,
  ANNOUNCEMENT_MAX_TITLE,
  ANNOUNCEMENT_SUGGESTED_TITLE,
  announcementFormError,
  type AnnouncementField,
} from '#shared/utils/announcement'
import { todayTaipei } from '#shared/utils/slot'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '公告｜後台' })

const { data, refresh } = await useFetch<AdminAnnouncements>('/api/admin/announcements')

type Item = AdminAnnouncements['items'][number]
const STATE: Record<Item['state'], [label: string, look: string]> = {
  showing: ['顯示中', 'bg-free-bg text-free-fg'],
  upcoming: ['還沒開始', 'bg-mine-bg text-mine-fg'],
  ended: ['已結束', 'bg-off-bg text-off-fg'],
}
/** 首頁最多顯示幾則（D5） */
const HOME_LIMIT = 3

const items = computed(() => data.value?.items ?? [])
/** 還沒結束的，照首頁順序（API 已經排好） */
const open = computed(() => items.value.filter(a => a.state !== 'ended'))
const ended = computed(() => items.value.filter(a => a.state === 'ended'))

/** 「2026/11/08」 */
const day = (date: string) => date.replaceAll('-', '/')

type ApiError = { data?: { data?: { code?: string, field?: string } } }
const FIELD_TEXT: Record<string, string> = {
  title: '請填內容。',
  note: `備註最多 ${ANNOUNCEMENT_MAX_NOTE} 字。`,
  start_date: '請填開始日。',
  end_date: '結束日不能早於開始日。',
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
const form = reactive({ title: '', note: '', start_date: todayTaipei(), end_date: '' })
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
  Object.assign(form, { title: '', note: '', start_date: todayTaipei(), end_date: '' })
  touched.clear()
}
function startEdit(a: Item) {
  editing.value = a
  Object.assign(form, { title: a.title, note: a.note, start_date: a.start_date, end_date: a.end_date })
  touched.clear()
  formMessage.value = null
}

async function submit() {
  if (formError.value || busy.value) return
  const target = editing.value
  busy.value = true
  formMessage.value = null
  listMessage.value = null
  const body = { title: form.title.trim(), note: form.note.trim(), start_date: form.start_date, end_date: form.end_date }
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

/** 今天首頁的跑馬燈會怎麼顯示：照順序取顯示中的前 3 則；正在新增的排在最前面，正在修改的換成表單上的內容 */
const preview = computed(() => {
  const title = form.title.trim()
  const today = todayTaipei()
  const inPeriod = form.start_date !== '' && form.start_date <= today && (!form.end_date || today <= form.end_date)
  let list: string[]
  if (editing.value) {
    const id = editing.value.id
    list = open.value
      .filter(a => (a.id === id ? inPeriod : a.state === 'showing'))
      .map(a => (a.id === id ? title : a.title))
    // 修改已經結束的公告、改到今天又顯示：它會排在還沒結束的公告前面還是後面，要看原本的順序，預覽先放最後
    if (editing.value.state === 'ended' && inPeriod) list.push(title)
  }
  else {
    list = [...(inPeriod ? [title] : []), ...open.value.filter(a => a.state === 'showing').map(a => a.title)]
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
    <PageHead title="公告" description="顯示在首頁的跑馬燈，照這裡的順序最多顯示 3 則。" />

    <div v-if="data" class="grid items-start gap-6 xl:grid-cols-[1fr_420px]">
      <AppPanel title="公告列表">
        <div class="grid gap-3">
          <NoticeBox v-if="listMessage" :tone="listMessage.tone">{{ listMessage.text }}</NoticeBox>
          <p v-if="!items.length" class="text-muted-foreground">還沒有公告。</p>

          <ol v-if="open.length" class="grid gap-3" aria-label="還沒結束的公告，照首頁的順序">
            <li
              v-for="(a, i) in open"
              :key="a.id"
              :class="['grid gap-3 rounded-lg border bg-card px-[18px] py-4 sm:grid-cols-[auto_1fr_auto]', editing?.id === a.id ? 'border-primary' : 'border-border']"
              data-testid="announcement-item"
            >
              <span class="text-[13px] font-bold text-muted-foreground sm:pt-0.5">第 {{ i + 1 }} 則</span>
              <div class="min-w-0">
                <h3 class="text-[16px] font-bold break-words">{{ a.title }}</h3>
                <p v-if="a.note" class="mt-0.5 text-[14px] break-words">{{ a.note }}</p>
                <p class="mt-0.5 text-[13px] text-muted-foreground">顯示期間 {{ day(a.start_date) }}–{{ day(a.end_date) }}</p>
              </div>
              <span :class="['inline-flex h-7 w-24 items-center justify-center justify-self-start rounded-full text-[12px] font-bold sm:justify-self-end', STATE[a.state][1]]">{{ STATE[a.state][0] }}</span>
              <div class="flex flex-wrap gap-2 sm:col-span-3 sm:justify-end">
                <!-- 第一則沒有「往前」、最後一則沒有「往後」；沒有的位置留空，按鈕不會跟著跳 -->
                <span class="w-16">
                  <ActionButton v-if="i > 0" kind="ghost" size="sm" class="w-16" :disabled="busy" :aria-label="`把「${a.title}」往前移`" @click="move(a, 'forward')">往前</ActionButton>
                </span>
                <span class="w-16">
                  <ActionButton v-if="i < open.length - 1" kind="ghost" size="sm" class="w-16" :disabled="busy" :aria-label="`把「${a.title}」往後移`" @click="move(a, 'backward')">往後</ActionButton>
                </span>
                <ActionButton kind="ghost" size="sm" class="w-16" :disabled="busy" :aria-label="`修改「${a.title}」`" @click="startEdit(a)">修改</ActionButton>
                <ActionButton kind="ghost" size="sm" class="w-16" :disabled="busy" :aria-label="`刪除「${a.title}」`" @click="deleting = a">刪除</ActionButton>
              </div>
            </li>
          </ol>

          <template v-if="ended.length">
            <h3 class="mt-2 text-[14px] font-bold text-muted-foreground">已結束（不會出現在首頁）</h3>
            <ul class="grid gap-3">
              <li
                v-for="a in ended"
                :key="a.id"
                :class="['grid gap-3 rounded-lg border bg-card px-[18px] py-4 sm:grid-cols-[1fr_auto]', editing?.id === a.id ? 'border-primary' : 'border-border opacity-70']"
                data-testid="announcement-item"
              >
                <div class="min-w-0">
                  <h3 class="text-[16px] font-bold break-words">{{ a.title }}</h3>
                  <p v-if="a.note" class="mt-0.5 text-[14px] break-words">{{ a.note }}</p>
                  <p class="mt-0.5 text-[13px] text-muted-foreground">顯示期間 {{ day(a.start_date) }}–{{ day(a.end_date) }}</p>
                </div>
                <span :class="['inline-flex h-7 w-24 items-center justify-center justify-self-start rounded-full text-[12px] font-bold sm:justify-self-end', STATE[a.state][1]]">{{ STATE[a.state][0] }}</span>
                <div class="flex flex-wrap gap-2 sm:col-span-2 sm:justify-end">
                  <ActionButton kind="ghost" size="sm" class="w-16" :disabled="busy" :aria-label="`修改「${a.title}」`" @click="startEdit(a)">修改</ActionButton>
                  <ActionButton kind="ghost" size="sm" class="w-16" :disabled="busy" :aria-label="`刪除「${a.title}」`" @click="deleting = a">刪除</ActionButton>
                </div>
              </li>
            </ul>
          </template>
        </div>
      </AppPanel>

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
          <div class="grid gap-4 sm:grid-cols-2">
            <FormField label="開始日" for="ann-start" :error="fieldError('start_date')">
              <input id="ann-start" v-model="form.start_date" class="tool-input w-full" type="date" :aria-invalid="!!fieldError('start_date') || undefined" @change="touched.add('start_date')">
            </FormField>
            <FormField label="結束日（必填）" for="ann-end" :error="fieldError('end_date')">
              <input id="ann-end" v-model="form.end_date" class="tool-input w-full" type="date" :min="form.start_date" :aria-invalid="!!fieldError('end_date') || undefined" @change="touched.add('end_date')" @blur="touched.add('end_date')">
            </FormField>
          </div>
          <div class="grid gap-1.5">
            <p class="text-[13px] font-bold">首頁預覽（今天）</p>
            <div class="flex h-11 items-center gap-3 overflow-hidden rounded-md bg-navy px-3 whitespace-nowrap text-white">
              <span class="rounded-sm bg-volt px-2.5 py-0.5 text-[13px] font-semibold text-volt-foreground">場館快訊</span>
              <span class="truncate">{{ preview || '今天首頁沒有公告' }}</span>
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

    <ConfirmDialog v-model:open="deleteOpen" title="刪除公告" confirm-text="確定刪除" danger :busy="busy" @confirm="confirmDelete">
      <p>確定要刪除「{{ deleting?.title }}」嗎？刪除後首頁馬上看不到，不能還原。</p>
    </ConfirmDialog>
  </div>
</template>
