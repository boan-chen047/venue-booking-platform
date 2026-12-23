<script setup lang="ts">
// 選時段＋確認預約（功能清單 B2；12/06 起畫面照 Stitch 設計稿「顧客端 — 選時段與確認預約」）。
// 點開始的時段、再點結束的時段，中間自動連起來，最多 3 小時；右邊即時顯示時段和金額，送出後保留 15 分鐘等付款。
import type { CreateBookingResult, DaySlots, VenueDetail } from '#shared/types/venue'
import { dateOptions, defaultSlot, formatHour, formatSlotDate, isBookable, todayTaipei, venueRange } from '#shared/utils/slot'
import { lostSlotText, pickRange, restoreRange, type HourRange } from '#shared/utils/slotRange'
import { WELCOME_PATH } from '#shared/utils/paths'
import { ChevronRight, Info, Zap } from '@lucide/vue'

// 手機、平板有固定在底部的送出列，版面會在頁尾底下留空間
definePageMeta({ bottomBar: true })

const route = useRoute()
const id = Number(route.params.id)
const { auth, me, login, refresh: refreshMe } = useMe()
// 已經建立、正要去付款的預約編號：從綠界按「上一頁」回來時，帶顧客到這筆的明細繼續付款（時段已經保留了）
let createdId: number | null = null
const { goPay } = usePayment({
  onRestore: () => {
    leaving = false
    sending.value = false
    if (createdId) navigateTo(`/my/bookings/${createdId}`, { replace: true })
  },
})
// 現在幾點（每 30 秒更新）：停在這頁跨過預約截止時間，時段會自己變成不能選
const now = useClock()

const { data: venue, error } = await useFetch<VenueDetail>(`/api/venues/${id}`)
if (error.value || !venue.value) throw createError(pageFailure(error.value, '找不到這個場地'))
useHead({ title: `選時段｜${venue.value.name}` })

// 開放時間用這個場地自己的（各場地可以不同，後台 D1 可以改）
// 送出失敗時會重新讀場地（管理者可能剛改了價格、開放時間），所以這兩個跟著場地資料算
const open = computed(() => venueRange(venue.value!))
// 日期選項用打開頁面時的時間算，不跟著時鐘走：停在頁面上過了今天最後一場的截止，
// 「今天」也留在選項裡（時段會顯示已過截止），不然選中的日期從選單消失，畫面會對不上
const openedAt = now.value
const dates = computed(() => dateOptions(openedAt, open.value))
const qDate = String(route.query.date ?? '')
const date = ref(dates.value.includes(qDate) ? qDate : defaultSlot(now.value, open.value).date)
const { data: day, refresh, status, error: slotsError } = await useFetch<DaySlots>(`/api/venues/${id}/slots`, { query: { date } })
// 後端回的日期可能跟問的不一樣（那天已經沒有能訂的時段，例如場地剛縮短開放時間）：畫面跟著後端的日期，
// 不然會把別天的時段畫在這天，點了也選不起來
watch(day, (d) => { if (d && d.date !== date.value) date.value = d.date }, { immediate: true })
// 換了日期、新的時段還沒讀回來：手上的還是上一天的資料，先不能選、不能送出。
// 讀取失敗（沒有資料）不算在這裡，照原本的樣子處理
const loading = computed(() => status.value === 'pending' || (!!day.value && day.value.date !== date.value))

const free = computed(() => (loading.value ? [] : (day.value?.slots ?? []).filter(s => s.status === 'free' && isBookable(date.value, s.hour, now.value)).map(s => s.hour)))

// 從前一頁帶來的日期已經不能訂、後端換成別天了（例如登入回來時已過截止、場地縮短開放時間）：
// 不預選時段（不然會選到別天的同一個時段，顧客可能訂到隔天），並說明換了哪一天
// 網址的日期要是真的存在的日期（手動改成 2026-99-99 之類的不提示，直接顯示後端回的那天）
const isRealDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d
const replacedFrom = isRealDate(qDate) && day.value && day.value.date !== qDate ? qDate : null

// 從前一頁帶來的時段：日期沒被換掉、整段都還空著才先選好。
// 時段讀不到時不知道還空不空：不選，也不說被訂走（畫面會顯示讀取失敗）
const restored = replacedFrom || !day.value ? { range: null, lost: null } : restoreRange(route.query.hour, route.query.hours, free.value)
const range = ref<HourRange | null>(restored.range)
const warning = ref<'max' | null>(null)
// 送出失敗時要給顧客看的說明；null 表示沒有
const problem = ref<string | null>(null)

// 帶來的日期或時段已經不能訂（例如登入的時候被別人保留了，A1）：打開頁面就說明原因，請顧客改選。
// 放在頁面最上面，手機不用往下捲就看得到；重新選了時段就收掉
function arrivalText(): string | null {
  if (!day.value) return null
  if (replacedFrom) return `${formatSlotDate(replacedFrom)} 已經沒有能預約的時段，改顯示 ${formatSlotDate(day.value.date)}。請重新選時段。`
  const { lost, range: kept } = restored
  if (lost === null) return null
  const why = lostSlotText(lost, day.value.slots.find(s => s.hour === lost)?.status)
  return kept ? `${why}。目前只選了 ${formatHour(kept.start)}，請確認或改選其他時段` : `${why}，請改選其他時段`
}
const arrivalNotice = ref(arrivalText())

// 停在這頁跨過了預約截止時間：選好的時段有一段已經不能訂了，清掉選取並說明是哪一個整點。
// 回傳 true 表示清掉了。時鐘 30 秒才走一次，所以送出前也用當下的時間再檢查一次
function dropUnbookable(at: Date): boolean {
  const r = range.value
  if (!r) return false
  for (let h = r.start; h <= r.end; h++) {
    // 時段讀不到（day 被清空）時只看截止時間：空的清單不代表被訂走（12/07 審查）
    if ((!day.value || free.value.includes(h)) && isBookable(date.value, h, at)) continue
    range.value = null
    warning.value = null
    arrivalNotice.value = null
    problem.value = isBookable(date.value, h, at)
      ? `${formatHour(h)} 已經不能預約了。請重新選時段。`
      : `${formatHour(h)} 已經過了預約截止時間（開場前 15 分鐘）。請重新選時段。`
    return true
  }
  return false
}
// 時段讀取失敗（day 被清空）時不檢查：空的清單不代表時段被訂走，不能拿來清掉顧客選好的時段（12/07 審查）
watch(free, () => { if (!loading.value && !sending.value && day.value) dropUnbookable(now.value) })

// 網址跟著目前的日期和選好的時段（replace，不多一筆上一頁）：頁首的「登入」只帶目前的網址，
// 這樣從頁首或「登入並送出」去登入，回來時段都還在；重新整理也一樣（12/07 審查）。
// 掛載時也對一次：網址帶來的時段可能在 initialRange() 被縮短或拿掉，不對的話頁首登入會帶回原本那一段
function syncQuery() {
  const r = range.value
  const q = { ...route.query, date: date.value, hour: r ? String(r.start) : undefined, hours: r ? String(r.end - r.start + 1) : undefined }
  if (q.date === route.query.date && q.hour === route.query.hour && q.hours === route.query.hours) return
  navigateTo({ query: q }, { replace: true })
}
watch([date, range], () => { if (import.meta.client) syncQuery() })
onMounted(syncQuery)

function pick(h: number) {
  if (loading.value || sending.value) return
  now.value = new Date() // 時鐘 30 秒才走一次：點的時候先對時，能選的時段用當下的時間算
  // 原本選的那段有一部分剛過截止：當作沒選，這次點的就是新的開始時間（不然要點兩次）
  const cur = range.value
  const stillOk = !!cur && Array.from({ length: cur.end - cur.start + 1 }, (_, i) => cur.start + i).every(x => free.value.includes(x))
  const r = pickRange(stillOk ? cur : null, h, free.value)
  range.value = r.range
  warning.value = r.warning
  problem.value = null
  arrivalNotice.value = null
}
function pickDate(d: string) {
  // 送出中不能換日期：送出的是哪一天，錯誤說明就要講哪一天
  if (sending.value || d === date.value) return
  date.value = d
  range.value = null
  warning.value = null
  problem.value = null
  arrivalNotice.value = null
}

const hours = computed(() => (range.value ? range.value.end - range.value.start + 1 : 0))
// 金額只是試算，以後端送出時算的為準（B2）
const amount = computed(() => hours.value * (venue.value?.price_per_hour ?? 0))
const summary = computed(() => [
  { label: '場地', value: venue.value!.name, mono: false },
  { label: '日期', value: formatSlotDate(date.value), mono: true },
  { label: '時段', value: range.value ? `${formatHour(range.value.start)}–${formatHour(range.value.end + 1)}（${hours.value} 小時）` : '還沒選', mono: true, accent: !!range.value },
  { label: '計費', value: range.value ? `$${venue.value!.price_per_hour.toLocaleString('en-US')} × ${hours.value} 小時` : '—', mono: true },
])

// 日期列的文字：今天顯示「今天」，其他顯示月份
const today = computed(() => todayTaipei(now.value)) // 停在頁面上過了午夜，「今天」也跟著換
const WEEK = ['日', '一', '二', '三', '四', '五', '六']
const dayChip = (d: string) => ({
  top: d === today.value ? '今天' : `${Number(d.slice(5, 7))} 月`,
  num: Number(d.slice(8, 10)),
  week: WEEK[new Date(`${d}T00:00:00Z`).getUTCDay()],
})

// 按鈕文字：還沒選時段時直接寫原因，不只是變灰（手機底部列較窄，用短一點的字）
const buttonText = (short = false) =>
  sending.value ? '送出中…' : !range.value ? '請先選時段' : me.value ? (short ? '送出並付款' : '送出並前往付款') : '登入並送出'
const rangeText = computed(() => range.value
  ? `${formatSlotDate(date.value)} ${formatHour(range.value.start)}–${formatHour(range.value.end + 1)}`
  : '還沒選時段')

/** 讀不到時段時按「重新讀取」：讀到了就把「請先重新讀取」的說明收掉；選好的時段不在了會另外說明 */
async function retrySlots() {
  problem.value = null
  await refresh()
}

// 送出沒成功時，把說明捲到看得見的地方：手機按的是底部固定列，說明在上面的時段面板裡，
// 選好的時段又被清掉，不捲過去看起來像沒反應（12/22 專案檢查）
const problemEl = useTemplateRef<HTMLElement>('problemEl')
async function showProblem() {
  await nextTick()
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  problemEl.value?.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' })
}
async function submit() {
  await trySubmit()
  if (problem.value) await showProblem()
}

const PENDING_LIMIT_TEXT = '你已經有 2 筆預約還沒付款。請先付款或取消，再預約新的時段。'
const sending = ref(false)
let leaving = false // 表單已經送去綠界，瀏覽器正在換頁
async function trySubmit() {
  if (!range.value || sending.value || loading.value) return
  if (dropUnbookable(new Date())) return
  // 送出的是按下去那一刻選的日期和時段；請求和錯誤說明都用這一份，等回應的時候畫面怎麼變都不影響
  const picked = { date: date.value, start: range.value.start, hours: hours.value }
  // 要登入、而且完成第一次登入才能預約（B2）。
  // 登入會離開這一頁，所以把選好的日期和時段放在網址裡帶著走，回來時還是選好的，不用重選（A1）。
  // 已登入要直接送出：手上要有這天的時段資料（讀不到時上面不檢查有沒有被訂走，不能就這樣送）
  if (me.value && !day.value) {
    problem.value = '暫時讀不到最新的時段，請先按「重新讀取」再送出。'
    return
  }
  if (!me.value) {
    const back = `/venues/${id}/book?date=${picked.date}&hour=${picked.start}&hours=${picked.hours}`
    if (auth.value.state === 'onboarding') return navigateTo(`${WELCOME_PATH}?redirect=${encodeURIComponent(back)}`)
    return login(back)
  }
  problem.value = null
  arrivalNotice.value = null
  sending.value = true
  try {
    const r = await $fetch<CreateBookingResult>('/api/bookings', {
      method: 'POST',
      body: { venue_id: id, date: picked.date, start_hour: picked.start, hours: picked.hours },
    })
    createdId = r.id
    // 預約建立了（時段已經鎖住），直接帶去綠界付款。
    // 去不成（例如網路斷了）就到預約明細，那裡有「前往付款」可以再按一次，時段不會因此掉。
    if (await goPay(r.id) === 'failed') await navigateTo(`/my/bookings/${r.id}`)
    else leaving = true
  }
  catch (e: unknown) {
    // 後端回的錯誤代碼在 data.data.code（04 第三章的錯誤代碼表），這裡換成給顧客看的話
    // reason：SUSPENDED 時是停權原因；SLOT_NOT_BOOKABLE 時 'closed' 表示暫停開放
    const info = (e as { data?: { data?: { code?: string, hour?: number, banned_until?: string, ban_reason?: string, reason?: string, retry_after?: number } } }).data?.data
    // 送出太頻繁（每分鐘 6 次）：時段沒有變，選好的留著，等一下直接再送
    if (info?.code === 'RATE_LIMITED') {
      problem.value = `送出太頻繁，請等 ${info.retry_after ?? 60} 秒後再送出。選好的時段還在。`
      return
    }
    const start = picked.start
    switch (info?.code) {
      case 'SLOT_TAKEN':
        problem.value = `${formatHour(info.hour ?? start)} 剛剛被別人保留了。請改選其他時段。`
        break
      case 'SLOT_NOT_BOOKABLE':
        problem.value = info.reason === 'closed'
          ? `此時段已暫停開放（${formatHour(info.hour ?? start)}）。請改選其他時段。`
          : '這個時段已經不能預約了（過了開場前 15 分鐘的截止時間，或場地調整了開放時間）。請改選其他時段。'
        break
      case 'PENDING_LIMIT':
        problem.value = PENDING_LIMIT_TEXT
        break
      case 'BANNED':
        // 禁約有兩種原因（11/26）：同一個月未付款 3 次、一天自己取消待付款第 5 次
        problem.value = `你的帳號因為${info.ban_reason === 'cancel_limit' ? '一天內取消太多次' : '多次沒有付款'}，暫時不能預約${info.banned_until ? `，到 ${new Date(info.banned_until).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' })} 為止` : ''}。`
        break
      case 'SUSPENDED':
        problem.value = `你的帳號已被停權，不能預約${info.reason ? `。原因：${info.reason}` : '。'}`
        break
      case 'UNAUTHENTICATED':
        // 登入過期了（例如在別的裝置申請過刪除帳號）：畫面上的登入狀態改成訪客，按鈕變成「登入並送出」，
        // 選好的時段留著，按下去會帶著這個時段去登入，回來照原本的規則重新檢查（12/03 檢查 R5-03）
        auth.value = { state: 'guest' }
        problem.value = '登入已經過期。選好的時段還在，請按「登入並送出」重新登入。'
        break
      case 'NOT_FOUND':
        // 開著這頁時場地被停用了
        problem.value = '這個場地已經停用，不能預約了。請回首頁改選其他場地。'
        break
      case 'ONBOARDING_REQUIRED':
        problem.value = '請先完成註冊（同意隱私權說明、填姓名電話）再預約。'
        break
      default:
        problem.value = '送出失敗，請稍後再試一次。'
    }
    // 時段狀態可能已經變了：清掉選取、重新載入（登入過期的不清，重新登入後直接送同一段）
    if (info?.code !== 'UNAUTHENTICATED') {
      range.value = null
      warning.value = null
    }
    // 場地也重新讀（管理者可能剛改了價格、開放時間）；讀不到（場地剛停用、網路斷了）就留著原本的資料，
    // 不然 useFetch 的 refresh 失敗會把場地清空，整頁連錯誤說明都不見
    await Promise.all([
      refresh(),
      $fetch<VenueDetail>(`/api/venues/${id}`).then((v) => { venue.value = v }).catch(() => {}),
      // 開著這頁時才被停權、禁約的：頂端的提示跟著出現（12/23 專案檢查）
      ...(info?.code === 'BANNED' || info?.code === 'SUSPENDED' ? [refreshMe().catch(() => {})] : []),
    ])
    if (info?.code === 'UNAUTHENTICATED') {
      // 等回應的時候過了當天最後一場的截止、或場地縮短開放時間，重新讀回來可能換成別天：
      // 留著選取會變成「別天的同一個整點」，重新登入後就訂到別天，所以清掉請顧客重選（12/07 審查）
      if (date.value !== picked.date) {
        range.value = null
        warning.value = null
        problem.value = `登入已經過期，而且 ${formatSlotDate(picked.date)} 已經沒有能預約的時段了。請重新登入後再選。`
      }
      // 時段重新讀取失敗：不知道選的時段還空不空，選取留著，不說「已經不能預約」。
      // 按「登入並送出」回來後，頁面重新讀時段，initialRange() 會再確認整段都還空著才選上（12/07 審查）
      else if (!day.value) {
        problem.value = '登入已經過期，而且暫時讀不到最新的時段。請按「登入並送出」重新登入，回來後會重新確認時段還能不能預約。'
      }
      // 同一天：送出中自動檢查（watch(free)）是停著的，這裡主動再檢查一次整段還能不能訂；
      // 不能訂就清掉並說明（剛被訂走、剛過截止）。還能訂的留著，網址也已經跟著選取（見上面的 syncQuery）
      else if (dropUnbookable(new Date())) {
        problem.value = `登入已經過期。${problem.value}`
      }
    }
  }
  finally {
    // 正在跳去綠界時按鈕維持「送出中」，不讓人再按一次
    if (!leaving) sending.value = false
  }
}
</script>

<template>
  <div v-if="venue">
  <main class="mx-auto w-[min(1280px,100%-32px)] pb-16 md:w-[min(1280px,100%-48px)]">
    <!-- 麵包屑＋場地橫幅（設計稿：小照片、場地名・選時段、說明，右邊每小時價格） -->
    <nav class="flex flex-wrap items-center gap-1 pt-8 text-muted-foreground" aria-label="麵包屑">
      <NuxtLink to="/" class="-my-1.5 inline-block py-1.5 hover:text-primary">首頁</NuxtLink>
      <ChevronRight class="size-4" aria-hidden="true" />
      <NuxtLink :to="`/venues/${id}`" class="-my-1.5 inline-block py-1.5 hover:text-primary">{{ venue.name }}</NuxtLink>
      <ChevronRight class="size-4" aria-hidden="true" />
      <span class="font-semibold text-foreground">選時段</span>
    </nav>
    <div class="mt-4 mb-6 flex flex-col justify-between gap-4 rounded-lg border border-border bg-card p-4 shadow-panel sm:flex-row sm:items-center">
      <div class="flex items-center gap-4">
        <!-- 手機上小照片會把標題擠成兩三行，藏起來 -->
        <div class="relative hidden h-16 w-24 shrink-0 overflow-hidden rounded-md sm:block">
          <VenueArt :photo-url="venue.photo_urls[0]" :type="venue.type" fill />
        </div>
        <div>
          <h1 class="font-brand text-[22px] leading-8 font-bold md:text-[26px] md:leading-9">{{ venue.name }}・選時段</h1>
          <p class="text-muted-foreground">點一下開始的時段，再點結束的時段，中間會自動連起來，最多連續 3 小時。</p>
        </div>
      </div>
      <PriceTag :amount="venue.price_per_hour" class="shrink-0 text-primary sm:justify-end" />
    </div>

    <NoticeBox v-if="arrivalNotice" tone="error" class="mb-6">{{ arrivalNotice }}</NoticeBox>

    <div class="grid items-stretch gap-6 lg:grid-cols-12">
      <!-- 電腦版：第二塊（選時段）往下撐滿，底部跟右邊的確認預約卡片切齊（12/07 使用者要求） -->
      <div class="grid min-w-0 content-start gap-6 lg:col-span-8 lg:grid-rows-[auto_1fr] lg:content-stretch">
        <AppPanel v-reveal title="1. 選擇開打日期" body="white" class="reveal">
          <template #actions><span class="text-[13px] font-semibold text-primary">開放今天起 30 天內預約</span></template>
          <div class="days -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            <button
              v-for="d in dates"
              :key="d"
              type="button"
              class="day"
              :aria-pressed="d === date"
              :aria-label="formatSlotDate(d)"
              :disabled="sending"
              @click="pickDate(d)"
            >
              <small>{{ dayChip(d).top }}</small><b>{{ dayChip(d).num }}</b><small>{{ dayChip(d).week }}</small>
            </button>
          </div>
        </AppPanel>

        <AppPanel v-reveal title="2. 選擇連打時段" body="white" class="reveal">
          <template #actions>
            <div class="legend flex flex-wrap gap-4 text-[13px] font-semibold text-muted-foreground">
              <span><i />空閒</span><span><i class="s" />你選的</span><span><i class="h" />保留中</span><span><i class="x" />不可預約</span>
            </div>
          </template>
          <SlotPicker v-if="day" :day="day" :now="now" :selected="range" :disabled="loading || sending" @pick="pick" />
          <LoadFailed v-else-if="slotsError" what="這天的時段" :error="slotsError" :busy="status === 'pending'" @retry="retrySlots" />
          <NoticeBox v-if="warning === 'max'" tone="warn" class="mt-4">一次最多 3 小時。要打更久，請送出後再預約下一段。</NoticeBox>
          <div v-if="problem" ref="problemEl" class="mt-4">
            <NoticeBox tone="error">
              {{ problem }}
              <NuxtLink v-if="problem === PENDING_LIMIT_TEXT" to="/my/payments" class="inline-block font-semibold text-primary underline">到「付／退款」處理</NuxtLink>
            </NoticeBox>
          </div>
        </AppPanel>
      </div>

      <!-- 確認預約：設計稿的「計分板」卡片，深藍標題列放金額（螢光綠） -->
      <aside v-reveal class="reveal flex flex-col overflow-hidden rounded-lg border border-border bg-card shadow-panel lg:col-span-4" aria-labelledby="confirm-title">
        <!-- 標題列只放兩個資訊：確認預約、金額（12/07 使用者要求，拿掉「確認預約清單」小標）。
             「金額」兩個字只給螢幕報讀軟體念，畫面上不顯示 -->
        <div class="flex items-center justify-between gap-4 bg-navy px-6 py-5 text-navy-foreground">
          <h2 id="confirm-title" class="font-brand text-[20px] leading-[30px] font-bold">確認預約</h2>
          <div class="flex items-center">
            <span class="sr-only">金額</span>
            <PriceTag :amount="amount" unit="" size="lg" class="justify-end text-volt" />
          </div>
        </div>
        <div class="flex flex-1 flex-col justify-between gap-6 p-6">
          <dl class="grid">
            <div v-for="s in summary" :key="s.label" class="flex items-center justify-between gap-4 border-b border-border py-2.5">
              <dt class="text-muted-foreground">{{ s.label }}</dt>
              <dd class="m-0 text-right" :class="[s.mono ? 'font-mono font-semibold tabular-nums' : 'font-semibold', s.accent && 'text-primary']">{{ s.value }}</dd>
            </div>
          </dl>
          <div class="grid gap-4">
            <div class="flex items-start gap-2 rounded-md bg-field p-4">
              <Info class="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
              <p class="text-muted-foreground">送出後時段會保留 15 分鐘，請在時間內透過綠界完成付款。金額以送出時的價格為準。</p>
            </div>
            <!-- 電腦版才在卡片裡放按鈕；手機、平板改用底部固定列，選完時段不用往下捲找 -->
            <ActionButton kind="book" size="wide" class="hidden h-[52px] text-[16px] lg:inline-flex" :disabled="!range || sending || loading" @click="submit">
              <Zap v-if="range && !sending" class="size-5" aria-hidden="true" />{{ buttonText() }}
            </ActionButton>
          </div>
        </div>
      </aside>
    </div>
  </main>

  <!-- 手機、平板的底部固定列：時段＋金額＋送出（跟場地詳細頁的預約列同一種樣式） -->
  <div
    class="fixed inset-x-0 bottom-0 z-20 flex items-center justify-between gap-3 rounded-t-xl border border-border bg-card px-4 pt-3 pb-4 shadow-panel lg:hidden"
  >
    <div class="min-w-0" aria-live="polite">
      <p class="truncate font-mono text-[13px] font-semibold" :class="range ? 'text-foreground' : 'text-muted-foreground'">{{ rangeText }}</p>
      <PriceTag :amount="amount" unit="" />
    </div>
    <ActionButton kind="book" :disabled="!range || sending || loading" @click="submit">{{ buttonText(true) }}</ActionButton>
  </div>
  </div>
</template>

<style scoped>
.days { scrollbar-width: thin; scrollbar-color: var(--color-border) transparent; }
/* 日期格（設計稿：月份／日期／星期三行，選中的主色底白字） */
.day {
  flex: none; width: 72px; height: 80px; border-radius: var(--radius-md); border: 1px solid var(--color-border); background: var(--color-field);
  cursor: pointer; display: grid; place-items: center; align-content: center; gap: 2px; line-height: 1.2;
  transition: border-color .12s ease-out;
}
.day:hover:not([aria-pressed="true"]) { border-color: var(--color-primary); }
.day b { font-family: var(--font-num); font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }
.day small { font-size: 12px; font-weight: 600; color: var(--color-muted-foreground); }
.day[aria-pressed="true"] { background: var(--color-primary); border-color: var(--color-primary); color: #fff; box-shadow: 0 1px 2px rgb(11 22 51 / .12); }
.day[aria-pressed="true"] small { color: #fff; }
.day:focus-visible { outline: 3px solid var(--color-ring); outline-offset: 2px; }
.legend i {
  display: inline-block; width: 12px; height: 12px; border-radius: 3px; vertical-align: -1px; margin-right: 6px;
  border: 1px solid var(--color-input); background: var(--color-card);
}
.legend i.s { background: var(--color-primary); border-color: var(--color-primary); }
.legend i.h { background: var(--color-amber); border-color: var(--color-amber); }
.legend i.x { background: var(--color-surface-high); border-color: var(--color-surface-high); }
</style>
