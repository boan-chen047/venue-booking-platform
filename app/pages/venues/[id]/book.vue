<script setup lang="ts">
// 選時段＋確認預約（設計稿 docs/設計稿/確認預約.html、功能清單 B2）。
// 點開始的時段、再點結束的時段，中間自動連起來，最多 3 小時；右邊即時顯示時段和金額，送出後保留 15 分鐘等付款。
import type { CreateBookingResult, DaySlots, VenueDetail } from '#shared/types/venue'
import { dateOptions, defaultSlot, formatHour, formatSlotDate, isBookable, maxHours, todayTaipei, venueRange } from '#shared/utils/slot'
import { pickRange, type HourRange } from '#shared/utils/slotRange'
import { WELCOME_PATH } from '#shared/utils/paths'

// 手機、平板有固定在底部的送出列，版面會在頁尾底下留空間
definePageMeta({ bottomBar: true })

const route = useRoute()
const id = Number(route.params.id)
const { auth, me, login } = useMe()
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
if (error.value || !venue.value) throw createError({ statusCode: 404, statusMessage: '找不到這個場地', fatal: true })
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
const { data: day, refresh, status } = await useFetch<DaySlots>(`/api/venues/${id}/slots`, { query: { date } })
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

// 從前一頁帶來的時段：日期沒被換掉、整段都還空著才先選好
function initialRange(): HourRange | null {
  if (replacedFrom) return null
  const h = Number(route.query.hour)
  if (!free.value.includes(h)) return null
  const n = Math.min(Math.max(Number(route.query.hours) || 1, 1), maxHours(h, open.value))
  for (let i = 0; i < n; i++) if (!free.value.includes(h + i)) return { start: h, end: h }
  return { start: h, end: h + n - 1 }
}
const range = ref<HourRange | null>(initialRange())
const warning = ref<'max' | null>(null)
// 送出失敗時要給顧客看的說明；null 表示沒有
const problem = ref<string | null>(replacedFrom && day.value
  ? `${formatSlotDate(replacedFrom)} 已經沒有能預約的時段，改顯示 ${formatSlotDate(day.value.date)}。請重新選時段。`
  : null)

// 停在這頁跨過了預約截止時間：選好的時段有一段已經不能訂了，清掉選取並說明是哪一個整點。
// 回傳 true 表示清掉了。時鐘 30 秒才走一次，所以送出前也用當下的時間再檢查一次
function dropUnbookable(at: Date): boolean {
  const r = range.value
  if (!r) return false
  for (let h = r.start; h <= r.end; h++) {
    if (free.value.includes(h) && isBookable(date.value, h, at)) continue
    range.value = null
    warning.value = null
    problem.value = isBookable(date.value, h, at)
      ? `${formatHour(h)} 已經不能預約了。請重新選時段。`
      : `${formatHour(h)} 已經過了預約截止時間（開場前 15 分鐘）。請重新選時段。`
    return true
  }
  return false
}
watch(free, () => { if (!loading.value && !sending.value) dropUnbookable(now.value) })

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
}
function pickDate(d: string) {
  // 送出中不能換日期：送出的是哪一天，錯誤說明就要講哪一天
  if (sending.value || d === date.value) return
  date.value = d
  range.value = null
  warning.value = null
  problem.value = null
}

const hours = computed(() => (range.value ? range.value.end - range.value.start + 1 : 0))
// 金額只是試算，以後端送出時算的為準（B2）
const amount = computed(() => hours.value * (venue.value?.price_per_hour ?? 0))
const summary = computed(() => [
  { label: '場地', value: venue.value!.name },
  { label: '日期', value: formatSlotDate(date.value) },
  { label: '時段', value: range.value ? `${formatHour(range.value.start)}–${formatHour(range.value.end + 1)}（${hours.value} 小時）` : '還沒選' },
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

const sending = ref(false)
let leaving = false // 表單已經送去綠界，瀏覽器正在換頁
async function submit() {
  if (!range.value || sending.value || loading.value) return
  if (dropUnbookable(new Date())) return
  // 送出的是按下去那一刻選的日期和時段；請求和錯誤說明都用這一份，等回應的時候畫面怎麼變都不影響
  const picked = { date: date.value, start: range.value.start, hours: hours.value }
  // 要登入、而且完成第一次登入才能預約（B2）。
  // 登入會離開這一頁，所以把選好的日期和時段放在網址裡帶著走，回來時還是選好的，不用重選（A1）。
  if (!me.value) {
    const back = `/venues/${id}/book?date=${picked.date}&hour=${picked.start}&hours=${picked.hours}`
    if (auth.value.state === 'onboarding') return navigateTo(`${WELCOME_PATH}?redirect=${encodeURIComponent(back)}`)
    return login(back)
  }
  problem.value = null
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
    const info = (e as { data?: { data?: { code?: string, hour?: number, banned_until?: string, ban_reason?: string, reason?: string } } }).data?.data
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
        problem.value = '你已經有 2 筆預約還沒付款。請先付款或取消，再預約新的時段。'
        break
      case 'BANNED':
        // 禁約有兩種原因（11/26）：同一個月未付款 3 次、一天自己取消待付款第 5 次
        problem.value = `你的帳號因為${info.ban_reason === 'cancel_limit' ? '一天內取消太多次' : '多次沒有付款'}，暫時不能預約${info.banned_until ? `，到 ${new Date(info.banned_until).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' })} 為止` : ''}。`
        break
      case 'SUSPENDED':
        problem.value = `你的帳號已被停權，不能預約${info.reason ? `。原因：${info.reason}` : '。'}`
        break
      case 'UNAUTHENTICATED':
        // 登入過期了（例如在別的裝置申請過刪除帳號）
        problem.value = '登入已經過期，請重新登入再送出。'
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
    // 時段狀態可能已經變了：清掉選取、重新載入
    range.value = null
    warning.value = null
    // 場地也重新讀（管理者可能剛改了價格、開放時間）；讀不到（場地剛停用、網路斷了）就留著原本的資料，
    // 不然 useFetch 的 refresh 失敗會把場地清空，整頁連錯誤說明都不見
    await Promise.all([
      refresh(),
      $fetch<VenueDetail>(`/api/venues/${id}`).then((v) => { venue.value = v }).catch(() => {}),
    ])
  }
  finally {
    // 正在跳去綠界時按鈕維持「送出中」，不讓人再按一次
    if (!leaving) sending.value = false
  }
}
</script>

<template>
  <div v-if="venue">
  <main class="mx-auto w-[min(1200px,100%-32px)] pb-16">
    <PageHead
      title="選時段"
      description="點一下開始的時段，再點結束的時段，中間會自動連起來，最多連續 3 小時。"
      :crumbs="[{ label: '首頁', to: '/' }, { label: venue.name, to: `/venues/${id}` }, { label: '選時段' }]"
    />

    <div class="grid items-stretch gap-6 lg:grid-cols-[1.6fr_1fr]">
      <div class="grid min-w-0 content-start gap-5">
        <AppPanel v-reveal title="日期" class="reveal">
          <template #actions><span class="text-sm text-muted-foreground">今天起 30 天內</span></template>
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

        <AppPanel v-reveal title="時段" class="reveal">
          <template #actions>
            <div class="legend flex flex-wrap gap-3.5 text-[13.5px] text-muted-foreground">
              <span><i />空閒</span><span><i class="s" />你選的</span><span><i class="h" />保留中</span><span><i class="x" />不可預約</span>
            </div>
          </template>
          <SlotPicker v-if="day" :day="day" :now="now" :selected="range" :disabled="loading || sending" @pick="pick" />
          <NoticeBox v-if="warning === 'max'" tone="warn" class="mt-4">一次最多 3 小時。要打更久，請送出後再預約下一段。</NoticeBox>
          <NoticeBox v-if="problem" tone="error" class="mt-4">{{ problem }}</NoticeBox>
        </AppPanel>
      </div>

      <AppPanel v-reveal title="確認預約" class="reveal flex flex-col [&>div]:flex [&>div]:flex-1 [&>div]:flex-col">
        <InfoList :items="summary" />
        <div class="mt-3.5 flex items-baseline justify-between border-t border-dashed border-border pt-3.5">
          <span class="font-bold">金額</span>
          <PriceTag :amount="amount" unit="" size="lg" />
        </div>
        <p class="mt-2.5 mb-4 text-sm text-muted-foreground">送出後時段會保留 15 分鐘，請在時間內完成付款。金額以送出時的價格為準。</p>
        <!-- 電腦版才在面板裡放按鈕；手機、平板改用底部固定列，選完時段不用往下捲找 -->
        <ActionButton kind="book" size="wide" class="mt-auto hidden h-[52px] text-[17px] lg:inline-flex" :disabled="!range || sending || loading" @click="submit">
          {{ buttonText() }}
        </ActionButton>
      </AppPanel>
    </div>
  </main>

  <!-- 手機、平板的底部固定列：時段＋金額＋送出（跟場地詳細頁的預約列同一種樣式） -->
  <div
    class="fixed inset-x-0 bottom-0 z-20 flex items-center justify-between gap-3 rounded-t-[18px] border border-border bg-card px-4 pt-3 pb-4 shadow-panel lg:hidden"
  >
    <div class="min-w-0" aria-live="polite">
      <p class="truncate text-sm font-bold" :class="range ? 'text-foreground' : 'text-muted-foreground'">{{ rangeText }}</p>
      <PriceTag :amount="amount" unit="" />
    </div>
    <ActionButton kind="book" :disabled="!range || sending || loading" @click="submit">{{ buttonText(true) }}</ActionButton>
  </div>
  </div>
</template>

<style scoped>
.days { scrollbar-width: thin; scrollbar-color: #C3CCD8 transparent; }
.day {
  flex: none; width: 72px; height: 72px; border-radius: 14px; border: 1.5px solid var(--color-border); background: var(--color-card);
  cursor: pointer; display: grid; place-items: center; line-height: 1.2;
}
.day b { font-family: var(--font-num); font-size: 26px; font-style: italic; }
.day small { font-size: 12.5px; color: var(--color-muted-foreground); }
.day[aria-pressed="true"] { background: var(--color-primary); border-color: var(--color-primary); color: #fff; }
.day[aria-pressed="true"] small { color: #fff; } /* 淺藍字在主色上只有 3.6:1，改白字 */
.day:focus-visible { outline: 3px solid var(--color-ring); outline-offset: 2px; }
.legend i {
  display: inline-block; width: 14px; height: 14px; border-radius: 4px; vertical-align: -2px; margin-right: 6px;
  border: 1.5px solid var(--color-border); background: var(--color-card);
}
.legend i.s { background: var(--color-mine-bg); border-color: var(--color-mine-bd); }
.legend i.h { background: #FFF3D6; border-color: #F5D58A; }
.legend i.x { background: var(--color-muted); border-color: var(--color-muted); }
</style>
