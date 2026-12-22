<script setup lang="ts">
// 後台・場地設定（設計稿 docs/設計稿/後台_場地設定.html、功能清單 D1）。
// 左邊是所有場地（含停用的），點一個在右邊改它的設定、停用或重新啟用、設定暫停開放。
// 11/30 起可以修改（migration 017）：每個動作在資料庫同一個交易裡檢查、寫入、記操作紀錄（E3）。
// 停用、縮短開放時間、暫停開放遇到已經有人訂的時段會被擋下，列出這些預約（D1-Q1、Q3）。
// 照片（12/01，migration 018）：上傳、刪除、用「往前」「往後」調順序，第一張當卡片照片（D1 規則 5、Q7）。
// 看哪一個場地記在網址上（?id=3）；沒帶就看第一個。帶了但找不到（場地刪掉了、網址打錯），顯示「找不到這個場地」，
// 不自動換成第一個：12/07 兩輪 BDD 同時跑，測試場地被另一邊刪掉，打開的頁面自動換成「羽球 A 場」，
// 兩張測試照片就傳到了正式場地；管理者拿到過期的連結也一樣會改錯場地（決策紀錄 12/10）
import type { AdminBookingConflict, AdminVenues } from '#shared/types/admin'
import { formatHour, formatSlotDate, todayTaipei } from '#shared/utils/slot'
import { PHOTO_MAX_BYTES, PHOTO_MAX_COUNT, PHOTO_MESSAGES, PHOTO_TYPES, photoName } from '#shared/utils/venuePhotos'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '場地設定｜後台' })

const { data, refresh, error, status } = await useFetch<AdminVenues>('/api/admin/venues')

const route = useRoute()
/** 網址有沒有指定場地（?id=） */
const wantedId = computed(() => {
  const id = route.query.id
  return typeof id === 'string' && id !== '' ? id : null
})
const current = computed(() => {
  const venues = data.value?.venues ?? []
  if (wantedId.value === null) return venues[0] ?? null
  return venues.find(v => String(v.id) === wantedId.value) ?? null
})
/** 網址指定的場地找不到：不顯示任何場地的表單，免得改到別的場地 */
const notFound = computed(() => !!data.value && wantedId.value !== null && !current.value)
const closures = computed(() => (data.value?.closures ?? []).filter(c => c.venue_id === current.value?.id))

/** 0～24 點的選項；開門可以選 0～23、關門 1～24 */
const HOURS = Array.from({ length: 25 }, (_, h) => h)

// ── 錯誤訊息 ──
const STATUS_TEXT: Record<AdminBookingConflict['status'], string> = { pending: '保留中', payment_confirming: '付款確認中', paid: '已付款', cancelling: '取消中' }
const FIELD_TEXT: Record<string, string> = {
  name: '請填場地名稱（50 字以內）。', type: '請填場地類型（30 字以內）。', capacity: '可容納人數要是 1～999 的整數。', price_per_hour: '價格要是 1～100,000 的整數。',
  hours: '開放時間不對：開門要早於關門；暫停開放要在場地的開放時間內。', reason: '請填暫停開放的原因。', date: '請選日期。',
  past: '開始時間已經過了，不能設定暫停開放（已經開始的時段顧客本來就訂不到）。', is_active: '狀態不對。', body: '沒有要修改的欄位。',
}
type ApiError = { data?: { data?: { code?: string, field?: string, conflicts?: AdminBookingConflict[] } } }
function explain(e: unknown, conflictLead: string): { text: string, conflicts: AdminBookingConflict[] } {
  const d = (e as ApiError).data?.data
  switch (d?.code) {
    case 'BOOKING_CONFLICT': return { text: conflictLead, conflicts: d.conflicts ?? [] }
    case 'VALIDATION_FAILED': return { text: FIELD_TEXT[d.field ?? ''] ?? '欄位格式不對，請檢查後再送出。', conflicts: [] }
    case 'CLOSURE_OVERLAP': return { text: '這段時間已經有暫停開放了，不能重疊。', conflicts: [] }
    case 'CLOSURE_STARTED': return { text: '已經開始的暫停開放不能取消。', conflicts: [] }
    case 'SLOT_BUSY': return { text: '這段時間剛好有人在預約，請稍等一下再試一次。', conflicts: [] }
    case 'NOT_FOUND': return { text: '找不到這筆資料，可能已經被別人改掉了，請重新整理。', conflicts: [] }
    case 'FORBIDDEN': return { text: '只有管理者可以操作。', conflicts: [] }
    default: return { text: '儲存失敗，請稍後再試一次。', conflicts: [] }
  }
}
function conflictText(c: AdminBookingConflict): string {
  const hold = c.status === 'pending' && c.hold_expires_at
    ? `，保留到 ${new Date(c.hold_expires_at).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`
    : ''
  return `${[c.customer, c.venue_name].filter(Boolean).join(' ')} ${formatSlotDate(c.date)} ${formatHour(c.start_hour)}–${formatHour(c.start_hour + c.hours)}（${STATUS_TEXT[c.status]}${hold}）`
}

// ── 修改場地 ──
const form = reactive({ name: '', type: '', price_per_hour: '', capacity: '', open_hour: 9, close_hour: 21, equipment: '', notes: '' })
/**
 * 表單載入當下的值（基準）。「改了哪些欄位」跟它比，不跟最新讀到的場地資料比：
 * 另一個分頁先改了價格、這邊動完照片重新讀資料後，沒動過的價格欄還是舊值，跟最新資料一比會被當成改過、存回舊價（12/03 檢查 R3-11）
 */
const baseline = shallowRef<typeof form>({ ...form })
type FormValues = typeof form
const formOf = (v: NonNullable<typeof current.value>): FormValues => ({
  name: v.name, type: v.type, price_per_hour: String(v.price_per_hour), capacity: String(v.capacity),
  open_hour: v.open_hour, close_hour: v.close_hour, equipment: v.equipment, notes: v.notes,
})
function resetForm() {
  const v = current.value
  if (!v) return
  baseline.value = formOf(v)
  Object.assign(form, baseline.value)
}
/** 這一欄算不算改過：名稱、類型、價格、人數去掉前後空白再比（送出時也是去掉空白送），其他照原樣比 */
const TRIMMED = new Set<keyof FormValues>(['name', 'type', 'price_per_hour', 'capacity'])
function edited(k: keyof FormValues): boolean {
  const a = form[k]
  const b = baseline.value[k]
  return TRIMMED.has(k) ? String(a).trim() !== String(b) : a !== b
}
// 同一個場地重新讀到新資料（別的分頁改了價格、動完照片後重讀）：沒編輯過的欄位跟著換成新值、基準也跟著換；
// 編輯過的欄位留著、基準不動，存的時候照樣當成有改（12/07 審查）
watch(current, (v, old) => {
  if (!v || !old || v.id !== old.id) return
  const next = formOf(v)
  const base: FormValues = { ...baseline.value }
  for (const k of Object.keys(next) as (keyof FormValues)[]) {
    if (edited(k)) continue
    Object.assign(form, { [k]: next[k] })
    Object.assign(base, { [k]: next[k] })
  }
  baseline.value = base
})
// 只在換場地時重設：同一個場地存檔後重新讀資料，不要洗掉另一個表單正在填的內容（存檔成功時自己重設）
watch(() => current.value?.id, resetForm, { immediate: true })
function revert() {
  resetForm()
  message.value = null
}

const saving = ref(false)
const message = ref<{ tone: 'info' | 'error', text: string, conflicts: AdminBookingConflict[] } | null>(null)
// 提示顯示在哪個按鈕旁邊：儲存的在表單下面；停用／重新啟用的在「設定暫停開放」旁邊（12/06 按鈕搬到那裡）
const messageAt = ref<'form' | 'active'>('form')
watch(() => current.value?.id, () => { message.value = null })

/**
 * 只送改了的欄位（PATCH）。數字欄位送填的文字（去掉前後空白），由後端檢查：
 * 在這裡先 Number() 的話，填錯的「abc」會變成 NaN、送出去變 null，被當成沒改
 */
const changes = computed(() => {
  if (!current.value) return {}
  const next: Record<string, unknown> = {}
  for (const k of Object.keys(baseline.value) as (keyof FormValues)[]) {
    if (edited(k)) next[k] = TRIMMED.has(k) ? String(form[k]).trim() : form[k]
  }
  return next
})
const dirty = computed(() => Object.keys(changes.value).length > 0)

// at＝'active' 是停用／重新啟用：只改狀態，成功後不重設表單，管理者改到一半還沒存的欄位留著（12/03 檢查 R3-11）
async function patch(body: Record<string, unknown>, done: string, conflictLead: string, at: 'form' | 'active' = 'form') {
  if (!current.value) return
  // 送出時是哪個場地：完成前管理者可能已經切到別的場地、開始填了，那時不要重設表單、也不顯示提示
  const venueId = current.value.id
  saving.value = true
  message.value = null
  // 停用和暫停開放的提示框在同一個表單裡：按停用時，清掉暫停開放上一次的提示，兩個不會同時出現（12/07 審查）
  if (at === 'active') closureMessage.value = null
  messageAt.value = at
  try {
    await $fetch(`/api/admin/venues/${venueId}`, { method: 'PATCH', body })
    await refresh()
    if (current.value?.id === venueId) {
      if (at === 'form') resetForm()
      message.value = { tone: 'info', text: done, conflicts: [] }
    }
  }
  catch (e) {
    if (current.value?.id === venueId) message.value = { tone: 'error', ...explain(e, conflictLead) }
  }
  finally {
    saving.value = false
  }
}
const save = () => patch(changes.value, '已儲存。', '有預約落在新的開放時間外，不能修改。請先處理這些預約：')
const toggleActive = () => current.value && patch(
  { is_active: !current.value.is_active },
  current.value.is_active ? '已停用，首頁看不到這個場地了。' : '已重新啟用，首頁又看得到這個場地了。',
  '還有預約，不能停用。請先處理這些預約：',
  'active',
)

// ── 新增場地 ──
const creating = ref(false)
const createForm = reactive({ name: '', type: '', capacity: '', price_per_hour: '', open_hour: 9, close_hour: 21 })
const createMessage = ref<string | null>(null)
const createBusy = ref(false)
async function createVenue() {
  // 送出期間不能再按，不然連按兩次會建兩個場地
  if (createBusy.value) return
  createBusy.value = true
  createMessage.value = null
  try {
    const r = await $fetch<{ id: number }>('/api/admin/venues', {
      method: 'POST',
      body: {
        name: createForm.name.trim(), type: createForm.type.trim(), capacity: createForm.capacity.trim() || undefined,
        // 沒填價格用預設每小時 300（D1 規則 1）；有填就照填的送，填錯由後端擋
        price_per_hour: createForm.price_per_hour.trim() || undefined,
        open_hour: createForm.open_hour, close_hour: createForm.close_hour,
      },
    })
    await refresh()
    creating.value = false
    Object.assign(createForm, { name: '', type: '', capacity: '', price_per_hour: '', open_hour: 9, close_hour: 21 })
    await navigateTo({ query: { id: r.id } })
  }
  catch (e) {
    createMessage.value = explain(e, '').text
  }
  finally {
    createBusy.value = false
  }
}

// ── 照片（D1 規則 5、Q7，migration 018） ──
const photoMessage = ref<{ tone: 'info' | 'error', text: string } | null>(null)
watch(() => current.value?.id, () => { photoMessage.value = null })
const photoBusy = ref(false)
/** 讀不到的照片網址（縮圖改顯示「照片讀不到」） */
const brokenPhotos = ref(new Set<string>())
const PHOTO_CODE_TEXT: Record<string, string> = { PHOTO_TYPE: PHOTO_MESSAGES.type, PHOTO_SIZE: PHOTO_MESSAGES.size, PHOTO_LIMIT: PHOTO_MESSAGES.limit }
function photoError(e: unknown, fallback: string): string {
  const code = (e as ApiError).data?.data?.code ?? (e as { code?: string }).code
  if (code && PHOTO_CODE_TEXT[code]) return PHOTO_CODE_TEXT[code]
  if (code) return explain(e, '').text
  return fallback
}

/**
 * 照片的動作共用：送出時是哪個場地，完成前管理者切到別的場地就不顯示提示（跟上面的表單一樣）。
 * 一次只做一個動作，連按不會重複上傳或連移兩格
 */
async function photoAction(run: (venueId: number) => Promise<unknown>, done: string, failed: string) {
  const v = current.value
  if (!v || photoBusy.value) return
  const venueId = v.id
  photoBusy.value = true
  photoMessage.value = null
  try {
    await run(venueId)
    await refresh()
    if (current.value?.id === venueId) photoMessage.value = { tone: 'info', text: done }
  }
  catch (e) {
    if (current.value?.id === venueId) photoMessage.value = { tone: 'error', text: photoError(e, failed) }
  }
  finally {
    photoBusy.value = false
  }
}

/**
 * 上傳：先跟後端拿一次性的上傳網址，瀏覽器直接把檔案傳到 Storage，再請後端加進場地。
 * 照片不經過我們的伺服器：Vercel 的函式收的請求最大 4.5MB（整個請求），上限 4.5MB 的照片經過伺服器傳不進來（04 照片 API）。
 * 格式、大小、張數前端先擋一次（D1-Q2），後端和儲存空間都會再擋
 */
function uploadPhoto(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // 同一個檔案再選一次也要觸發
  const v = current.value
  if (!file || !v || photoBusy.value) return
  const local = !Object.hasOwn(PHOTO_TYPES, file.type)
    ? PHOTO_MESSAGES.type
    : file.size > PHOTO_MAX_BYTES ? PHOTO_MESSAGES.size : v.photo_urls.length >= PHOTO_MAX_COUNT ? PHOTO_MESSAGES.limit : null
  if (local) {
    photoMessage.value = { tone: 'error', text: local }
    return
  }
  return photoAction(async (venueId) => {
    const signed = await $fetch<{ path: string, url: string }>(`/api/admin/venues/${venueId}/photos/upload-url`, {
      method: 'POST', body: { name: file.name, type: file.type, size: file.size },
    })
    const put = await fetch(signed.url, { method: 'PUT', body: file, headers: { 'content-type': file.type, 'x-upsert': 'false' } })
    // 儲存空間擋下（大小、格式）時照一樣的說法；其他錯誤顯示「上傳失敗」。
    // Storage 有時回 400、把 413／415 放在回應的 statusCode 欄位，兩個都看
    if (!put.ok) {
      const detail = await put.json().catch(() => ({})) as { statusCode?: string | number }
      const status = Number(detail.statusCode ?? put.status)
      throw Object.assign(new Error(`storage ${put.status}`), { code: status === 413 ? 'PHOTO_SIZE' : status === 415 ? 'PHOTO_TYPE' : undefined })
    }
    await $fetch<{ photo_urls: string[] }>(`/api/admin/venues/${venueId}/photos`, { method: 'POST', body: { path: signed.path } })
  }, '上傳成功。', '上傳失敗，請稍後再試一次。')
}
const movePhoto = (url: string, direction: 'forward' | 'backward') => photoAction(
  venueId => $fetch<{ photo_urls: string[] }>(`/api/admin/venues/${venueId}/photos/move`, { method: 'POST', body: { url, direction } }),
  '已調整照片順序。',
  '調整順序失敗，請重新整理後再試一次。',
)
const deletePhoto = (url: string) => photoAction(
  venueId => $fetch<{ photo_urls: string[] }>(`/api/admin/venues/${venueId}/photos`, { method: 'DELETE', body: { url } }),
  '已刪除照片。',
  '刪除失敗，請重新整理後再試一次。',
)

// ── 暫停開放 ──
const closureForm = reactive({ date: '', start_hour: 9, end_hour: 21, reason: '' })
// 換場地：時間重設成新場地的整段開放時間，日期和原因也清掉，要重新選過才能送出；
// 不然上一個場地填的日期會帶過來，直接按送出就把新場地整天關掉（12/03 檢查 R9-03）
watch(() => current.value?.id, () => {
  const v = current.value
  if (v) Object.assign(closureForm, { date: '', reason: '', start_hour: v.open_hour, end_hour: v.close_hour })
}, { immediate: true })
// 同一個場地改了開放時間：暫停開放的開始、結束超出新範圍就夾回來，不然下拉選單會變空白
watch(() => [current.value?.open_hour, current.value?.close_hour], () => {
  const v = current.value
  if (!v) return
  closureForm.start_hour = Math.min(Math.max(closureForm.start_hour, v.open_hour), v.close_hour - 1)
  closureForm.end_hour = Math.min(Math.max(closureForm.end_hour, closureForm.start_hour + 1), v.close_hour)
})
const closureMessage = ref<{ tone: 'info' | 'error', text: string, conflicts: AdminBookingConflict[] } | null>(null)
watch(() => current.value?.id, () => { closureMessage.value = null })
const closureSaving = ref(false)
async function addClosure() {
  if (!current.value || closureSaving.value || saving.value) return // 停用還在送出時不能同時設定暫停開放（按 Enter 送出也擋）
  // 送出時是哪個場地：完成前切到別的場地的話，不要把提示顯示在新場地、也不要清掉新場地正在填的原因
  const venueId = current.value.id
  closureSaving.value = true
  closureMessage.value = null
  if (messageAt.value === 'active') message.value = null // 同上：清掉停用上一次的提示
  try {
    await $fetch(`/api/admin/venues/${venueId}/closures`, {
      method: 'POST',
      body: { date: closureForm.date, start_hour: closureForm.start_hour, end_hour: closureForm.end_hour, reason: closureForm.reason.trim() },
    })
    await refresh()
    if (current.value?.id === venueId) {
      closureForm.reason = ''
      closureMessage.value = { tone: 'info', text: '已設定暫停開放。', conflicts: [] }
    }
  }
  catch (e) {
    if (current.value?.id === venueId) closureMessage.value = { tone: 'error', ...explain(e, '這段時間已經有人訂了，不能暫停開放。請先處理這些預約：') }
  }
  finally {
    closureSaving.value = false
  }
}

/** 還沒開始的才能取消（Q5）；畫面上的判斷只決定要不要放按鈕，後端會再檢查一次 */
// 頁面開著跨過開始時間，「取消」按鈕要跟著消失：每 30 秒更新一次現在時間
const now = useState('admin-venues-now', () => Date.now())
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  now.value = Date.now()
  timer = setInterval(() => { now.value = Date.now() }, 30e3)
})
onBeforeUnmount(() => clearInterval(timer))
const notStarted = (c: { date: string, start_hour: number }) => Date.parse(`${c.date}T${String(c.start_hour).padStart(2, '0')}:00:00+08:00`) > now.value
const cancelling = ref<number | null>(null)
async function cancelClosure(id: number) {
  if (cancelling.value !== null) return
  const venueId = current.value?.id
  cancelling.value = id
  closureMessage.value = null
  if (messageAt.value === 'active') message.value = null
  try {
    await $fetch(`/api/admin/closures/${id}`, { method: 'DELETE' })
    await refresh()
    if (current.value?.id === venueId) closureMessage.value = { tone: 'info', text: '已取消暫停開放，時段重新開放了。', conflicts: [] }
  }
  catch (e) {
    if (current.value?.id === venueId) closureMessage.value = { tone: 'error', ...explain(e, '') }
  }
  finally {
    cancelling.value = null
  }
}

// ── 確認視窗：停用場地、刪除照片、取消暫停開放先問一次（12/22 使用者決定），以前一按就生效 ──
interface Question { title: string, text: string, confirm: string, cancel?: string, danger: boolean, run: () => unknown }
const question = ref<Question | null>(null)
const questionOpen = computed({
  get: () => question.value !== null,
  set: (v) => { if (!v) question.value = null },
})
const questionBusy = computed(() => saving.value || photoBusy.value || cancelling.value !== null)
// 換了場地（例如按上一頁）就收起來，不會確認到別的場地
watch(() => current.value?.id, () => { question.value = null })
async function answerYes() {
  if (!question.value || questionBusy.value) return
  // 做完才關；成功或被擋下的說明顯示在原本的按鈕旁邊
  await question.value.run()
  question.value = null
}
function askDeactivate() {
  question.value = {
    title: '停用場地', confirm: '確定停用', danger: true, run: toggleActive,
    text: `停用後，首頁馬上看不到「${current.value!.name}」，顧客也不能預約。之後可以按「重新啟用」恢復。`,
  }
}
function askDeletePhoto(url: string) {
  question.value = {
    title: '刪除照片', confirm: '確定刪除', danger: true, run: () => deletePhoto(url),
    text: `確定要刪除「${photoName(url)}」嗎？刪除後不能還原，要重新上傳。`,
  }
}
function askCancelClosure(c: { id: number, date: string, start_hour: number, end_hour: number }) {
  question.value = {
    title: '取消暫停開放', confirm: '確定取消', cancel: '先不要', danger: false, run: () => cancelClosure(c.id),
    text: `${formatSlotDate(c.date)} ${formatHour(c.start_hour)}–${formatHour(c.end_hour)} 會馬上重新開放預約。有人訂了之後，就不能再設成暫停開放。`,
  }
}

// 電腦版左右兩欄各自上下捲動（12/06 使用者要求：整頁不會那麼長）。
// 換場地時右邊捲回最上面，不然會停在上一個場地捲到的位置；一打開頁面，左邊捲到選中的場地
const listPane = ref<HTMLElement>()
const formPane = ref<HTMLElement>()
watch(() => current.value?.id, () => {
  formPane.value?.scrollTo({ top: 0 })
  showForm()
}, { flush: 'post' })
/** 手機、平板的場地內容在列表下面，選了場地後捲過去 */
const showForm = () => revealPanel(formPane.value, '(min-width: 64rem)')
// 打開時把選中的場地捲進左欄看得到的地方。只在電腦版兩欄各自捲動時做（條件跟 main.css 的 desk 一樣），而且只捲左欄自己：
// 手機、平板左欄沒有自己的捲動區，用 scrollIntoView 會把整頁拉下去、跳過頁首（12/07 審查）
onMounted(() => {
  const pane = listPane.value
  const item = pane?.querySelector<HTMLElement>('[aria-current="true"]')
  if (!pane || !item || !window.matchMedia('(min-width: 1024px) and (pointer: fine)').matches) return
  const top = item.getBoundingClientRect().top - pane.getBoundingClientRect().top
  if (top < 0 || top + item.offsetHeight > pane.clientHeight) pane.scrollTop += top - 8
})
</script>

<template>
  <div>
    <PageHead title="場地設定" description="場地的價格、開放時間、資訊，和暫停開放的時段。">
      <ActionButton kind="primary" class="w-[132px]" @click="creating = !creating">{{ creating ? '取消新增' : '＋ 新增場地' }}</ActionButton>
    </PageHead>

    <AppPanel v-if="creating" title="新增場地" class="mb-5">
      <form class="grid gap-4" @submit.prevent="createVenue">
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label="名稱" for="new-name"><TextInput id="new-name" v-model="createForm.name" /></FormField>
          <FormField label="類型" for="new-type" hint="例如：羽球場、桌球室"><TextInput id="new-type" v-model="createForm.type" /></FormField>
          <FormField label="可容納人數" for="new-cap"><TextInput id="new-cap" v-model="createForm.capacity" inputmode="numeric" /></FormField>
          <FormField label="價格（每小時）" for="new-price" hint="沒填用預設 $300"><TextInput id="new-price" v-model="createForm.price_per_hour" inputmode="numeric" /></FormField>
          <FormField label="開門" for="new-open">
            <select id="new-open" v-model.number="createForm.open_hour" class="tool-input h-12"><option v-for="h in HOURS.slice(0, 24)" :key="h" :value="h">{{ formatHour(h) }}</option></select>
          </FormField>
          <FormField label="關門" for="new-close">
            <select id="new-close" v-model.number="createForm.close_hour" class="tool-input h-12"><option v-for="h in HOURS.slice(1)" :key="h" :value="h">{{ formatHour(h) }}</option></select>
          </FormField>
        </div>
        <NoticeBox v-if="createMessage" tone="error">{{ createMessage }}</NoticeBox>
        <div class="flex justify-end"><ActionButton kind="primary" type="submit" class="w-[132px]" :disabled="createBusy">新增</ActionButton></div>
      </form>
    </AppPanel>

    <!-- 電腦版：左右兩欄固定在畫面高度內、各自捲動（捲過標題後整塊停住）；手機、平板照原本上下排、整頁捲動 -->
    <LoadFailed v-if="error" what="場地" :error="error" :busy="status === 'pending'" @retry="refresh()" />
    <div v-if="data" class="grid items-start gap-6 lg:grid-cols-[340px_1fr] desk:sticky desk:top-4 desk:h-[calc(100dvh-32px)] desk:items-stretch">
      <div ref="listPane" class="min-h-0 desk:overflow-y-auto desk:overscroll-contain desk:pb-1">
      <AppPanel>
        <p v-if="!data.venues.length" class="text-muted-foreground">還沒有場地。</p>
        <ul class="grid gap-2" aria-label="場地列表">
          <li v-for="v in data.venues" :key="v.id">
            <NuxtLink
              :to="{ query: { id: v.id } }"
              :aria-current="v.id === current?.id ? 'true' : undefined"
              :class="['grid grid-cols-[64px_1fr_auto] items-center gap-3.5 rounded-lg border-[1.5px] border-transparent p-2.5 hover:bg-card aria-[current=true]:border-primary aria-[current=true]:bg-card', !v.is_active && 'opacity-60']"
              @click="v.id === current?.id && showForm()"
            >
              <span class="relative block h-11 w-16 overflow-hidden rounded-md"><VenueArt :type="v.type" :photo-url="v.photo_urls[0]" fill /></span>
              <span class="min-w-0">
                <b class="block truncate">{{ v.name }}</b>
                <small class="text-muted-foreground">{{ v.is_active ? `${money(v.price_per_hour)}／小時・${v.capacity} 人` : '已停用' }}</small>
              </span>
              <span :class="['rounded-full px-2.5 py-0.5 text-[12px] font-bold', v.is_active ? 'bg-free-bg text-free-fg' : 'bg-off-bg text-off-fg']">{{ v.is_active ? '啟用' : '停用' }}</span>
            </NuxtLink>
          </li>
        </ul>
      </AppPanel>
      </div>

      <div v-if="current" ref="formPane" tabindex="-1" class="grid min-h-0 scroll-mt-4 outline-none auto-rows-max content-start gap-5 desk:overflow-y-auto desk:overscroll-contain desk:pr-1 desk:pb-1">
        <AppPanel :title="current.name">

          <form class="grid gap-4" @submit.prevent="save">
            <div class="grid gap-4 sm:grid-cols-2">
              <FormField label="名稱" for="v-name"><TextInput id="v-name" v-model="form.name" /></FormField>
              <FormField label="類型" for="v-type"><TextInput id="v-type" v-model="form.type" /></FormField>
              <FormField label="價格（每小時）" for="v-price" hint="只影響之後送出的預約"><TextInput id="v-price" v-model="form.price_per_hour" inputmode="numeric" /></FormField>
              <FormField label="可容納人數" for="v-cap"><TextInput id="v-cap" v-model="form.capacity" inputmode="numeric" /></FormField>
              <FormField label="開門" for="v-open">
                <select id="v-open" v-model.number="form.open_hour" class="tool-input h-12"><option v-for="h in HOURS.slice(0, 24)" :key="h" :value="h">{{ formatHour(h) }}</option></select>
              </FormField>
              <FormField label="關門" for="v-close">
                <select id="v-close" v-model.number="form.close_hour" class="tool-input h-12"><option v-for="h in HOURS.slice(1)" :key="h" :value="h">{{ formatHour(h) }}</option></select>
              </FormField>
            </div>
            <!-- 設備、注意事項都是一項一列（12/22 使用者要求）；設備每一項可以挑圖示，注意事項不配圖示 -->
            <FormField label="設備" for="v-equip" hint="左邊的圖示按了可以換；沒挑的顯示打勾。">
              <ListEditor id="v-equip" v-model="form.equipment" noun="設備" icons placeholder="例如：冷氣" />
            </FormField>
            <FormField label="注意事項" for="v-notes">
              <ListEditor id="v-notes" v-model="form.notes" noun="注意事項" placeholder="例如：請穿室內運動鞋" :maxlength="100" />
            </FormField>

            <NoticeBox v-if="message && messageAt === 'form'" :tone="message.tone">
              {{ message.text }}
              <ul v-if="message.conflicts.length" class="mt-1.5 list-disc pl-5">
                <li v-for="c in message.conflicts" :key="c.booking_id">{{ conflictText(c) }}</li>
              </ul>
            </NoticeBox>
            <div class="flex justify-end gap-2.5">
              <ActionButton kind="ghost" class="w-[112px]" :disabled="!dirty || saving" @click="revert">復原</ActionButton>
              <ActionButton kind="primary" type="submit" class="w-[112px]" :disabled="!dirty || saving">儲存</ActionButton>
            </div>
          </form>

          <section class="mt-5 grid gap-3 border-t border-border pt-5" aria-label="照片">
            <div class="flex flex-wrap items-center justify-between gap-2.5">
              <p class="text-[13px] font-bold text-muted-foreground">照片（JPG、PNG、WebP，每張 4.5MB 以內，最多 5 張；第一張是卡片照片）</p>
              <!-- 檔案選擇框藏起來，用跟按鈕一樣大小的 label 點開（固定尺寸，04 第六章） -->
              <label
                :class="['inline-flex h-10 w-[112px] shrink-0 items-center justify-center rounded-md text-[14px] font-bold text-white has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring', photoBusy ? 'pointer-events-none bg-surface-high text-muted-foreground' :'cursor-pointer bg-primary shadow-soft hover:bg-primary-hover']"
              >
                {{ photoBusy ? '處理中…' : '上傳照片' }}
                <input type="file" accept="image/jpeg,image/png,image/webp" class="sr-only" aria-label="上傳照片" :disabled="photoBusy" @change="uploadPhoto">
              </label>
            </div>
            <ul v-if="current.photo_urls.length" class="grid grid-cols-[repeat(auto-fill,minmax(216px,1fr))] gap-3">
              <li v-for="(url, i) in current.photo_urls" :key="url" class="grid gap-1.5" :aria-label="photoName(url)">
                <div class="relative aspect-[2/1] overflow-hidden rounded-md bg-muted">
                  <!-- 讀不到的照片顯示文字，管理者看得出來是哪張壞了、可以刪掉重傳（12/03 檢查 R2-10） -->
                  <span v-if="brokenPhotos.has(url)" class="flex size-full items-center justify-center text-[13px] text-muted-foreground">照片讀不到</span>
                  <img v-else :ref="(el) => { if (isBrokenImage(el)) brokenPhotos.add(url) }" :src="url" :alt="photoName(url)" class="size-full object-cover" loading="lazy" @error="brokenPhotos.add(url)">
                  <span v-if="i === 0" class="absolute top-1.5 left-1.5 rounded-[5px] bg-black/50 px-1.5 text-[11px] font-bold text-white">卡片照片</span>
                </div>
                <p class="truncate text-[13px]" :title="photoName(url)">{{ photoName(url) }}</p>
                <!-- 第一張沒有「往前」、最後一張沒有「往後」（Q7）；沒有的位置留空，按鈕不會跟著跳 -->
                <div class="flex gap-1.5">
                  <ActionButton v-if="i > 0" kind="ghost" size="sm" class="w-16" :disabled="photoBusy" @click="movePhoto(url, 'forward')">往前</ActionButton>
                  <span v-else class="w-16 shrink-0" />
                  <ActionButton v-if="i < current.photo_urls.length - 1" kind="ghost" size="sm" class="w-16" :disabled="photoBusy" @click="movePhoto(url, 'backward')">往後</ActionButton>
                  <span v-else class="w-16 shrink-0" />
                  <ActionButton kind="danger" size="sm" class="w-16" :disabled="photoBusy" @click="askDeletePhoto(url)">刪除</ActionButton>
                </div>
              </li>
            </ul>
            <p v-else class="text-muted-foreground">還沒有照片，首頁卡片顯示預設的圖。</p>
            <NoticeBox v-if="photoMessage" :tone="photoMessage.tone">{{ photoMessage.text }}</NoticeBox>
          </section>

          <!-- 暫停開放跟場地設定放在同一個面板、用分隔線隔開（12/06 使用者要求：不用另外一個區塊） -->
          <section class="mt-5 grid gap-4 border-t border-border pt-5" aria-labelledby="closure-title">
          <h3 id="closure-title" class="font-brand text-[17px] font-bold">暫停開放</h3>
          <form class="grid gap-4" aria-label="新增暫停開放" @submit.prevent="addClosure">
            <div class="grid gap-4 sm:grid-cols-[1.3fr_1fr_1fr]">
              <FormField label="日期" for="c-date"><input id="c-date" v-model="closureForm.date" type="date" :min="todayTaipei()" class="tool-input h-12" required></FormField>
              <FormField label="開始" for="c-start">
                <select id="c-start" v-model.number="closureForm.start_hour" class="tool-input h-12">
                  <option v-for="h in HOURS.slice(current.open_hour, current.close_hour)" :key="h" :value="h">{{ formatHour(h) }}</option>
                </select>
              </FormField>
              <FormField label="結束" for="c-end">
                <select id="c-end" v-model.number="closureForm.end_hour" class="tool-input h-12">
                  <option v-for="h in HOURS.slice(current.open_hour + 1, current.close_hour + 1)" :key="h" :value="h">{{ formatHour(h) }}</option>
                </select>
              </FormField>
            </div>
            <FormField label="原因" for="c-reason" hint="必填，只有後台看得到；要告訴顧客請另外發公告">
              <TextInput id="c-reason" v-model="closureForm.reason" />
            </FormField>
            <NoticeBox v-if="closureMessage" :tone="closureMessage.tone">
              {{ closureMessage.text }}
              <ul v-if="closureMessage.conflicts.length" class="mt-1.5 list-disc pl-5">
                <li v-for="c in closureMessage.conflicts" :key="c.booking_id">{{ conflictText(c) }}</li>
              </ul>
            </NoticeBox>
            <!-- 停用／重新啟用整個場地放在「設定暫停開放」旁邊（12/06 使用者要求，原本在面板右上角） -->
            <NoticeBox v-if="message && messageAt === 'active'" :tone="message.tone">
              {{ message.text }}
              <ul v-if="message.conflicts.length" class="mt-1.5 list-disc pl-5">
                <li v-for="c in message.conflicts" :key="c.booking_id">{{ conflictText(c) }}</li>
              </ul>
            </NoticeBox>
            <div class="flex flex-wrap justify-end gap-2.5">
              <!-- 停用和暫停開放在同一個表單、共用提示框：一個還在送出時，另一個先不能按（12/07 審查） -->
              <ActionButton :kind="current.is_active ? 'danger' : 'primary'" class="w-[132px]" :disabled="saving || closureSaving || cancelling !== null" @click="current.is_active ? askDeactivate() : toggleActive()">
                {{ current.is_active ? '停用場地' : '重新啟用' }}
              </ActionButton>
              <ActionButton kind="primary" type="submit" class="w-[132px]" :disabled="closureSaving || saving">設定暫停開放</ActionButton>
            </div>
          </form>
          <p v-if="!closures.length" class="text-muted-foreground">今天以後沒有暫停開放的時段。</p>
          <div v-else class="overflow-x-auto rounded-md border border-border bg-card">
            <table class="data-table">
              <thead><tr><th>日期</th><th>時段</th><th>原因</th><th /></tr></thead>
              <tbody>
                <tr v-for="c in closures" :key="c.id">
                  <td>{{ formatSlotDate(c.date) }}</td>
                  <td>{{ c.start_hour <= current.open_hour && c.end_hour >= current.close_hour ? '全天（' : '' }}{{ formatHour(c.start_hour) }}–{{ formatHour(c.end_hour) }}{{ c.start_hour <= current.open_hour && c.end_hour >= current.close_hour ? '）' : '' }}</td>
                  <td>{{ c.reason }}</td>
                  <td class="text-right">
                    <ActionButton v-if="notStarted(c)" kind="ghost" size="sm" class="w-[88px]" :disabled="cancelling !== null || saving" @click="askCancelClosure(c)">取消</ActionButton>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          </section>
        </AppPanel>
      </div>
      <AppPanel v-else-if="notFound">
        <NoticeBox tone="warn">
          找不到這個場地，可能已經刪除或網址打錯了。請從左邊的列表選場地，或
          <NuxtLink to="/admin/venues" class="font-bold underline">回到場地設定</NuxtLink>。
        </NoticeBox>
      </AppPanel>
    </div>

    <ConfirmDialog v-model:open="questionOpen" :title="question?.title ?? ''" :confirm-text="question?.confirm ?? ''" :cancel-text="question?.cancel" :danger="question?.danger" :busy="questionBusy" @confirm="answerYes">
      <p>{{ question?.text }}</p>
    </ConfirmDialog>
  </div>
</template>
