// 很多功能都用到的步驟（docs/情境討論/README.md「共用步驟」）：今天、場地、誰登入了、準備預約資料、檢查結果。
import { expect } from '@playwright/test'
import { Given, Then, When, type World } from './fixtures'
import { PEOPLE, check, db, displayName, type PersonName } from './support/db'
import { CLOCK_MARGIN_MS, realDate, taipeiTime } from './support/dates'
import { notification } from './support/ecpay'
import { open } from './support/ui'

// 步驟裡常用的片段。人名列出來，不用「任何字」去抓，才不會把「小美還沒登入」切成「小美還沒」＋「登入」
export const P = '(小明|小華|小美|王經理|李主任)'
export const D = '(\\d{4}/\\d{1,2}/\\d{1,2}|\\d{1,2}/\\d{1,2})' // 2026/12/06 或 11/10
export const H = '(\\d{1,2}):00'
const re = (s: string) => new RegExp(`^${s}$`)

/** 畫面上的狀態名稱 → 資料庫的狀態代碼（StatusChip.vue 的對照表反過來） */
export const BOOKING_STATUS: Record<string, string> = {
  待付款: 'pending', 付款確認中: 'payment_confirming', 已付款: 'paid', 取消中: 'cancelling',
  已失效: 'expired', 待退款: 'refund_pending', 已取消: 'cancelled',
}

// ─────────────── 今天、場地 ───────────────

Given(re('今天是 (\\d{4}/\\d{1,2}/\\d{1,2})（.）'), async ({ world }, date: string) => {
  world.anchor = date.split('/').map((x, i) => (i ? x.padStart(2, '0') : x)).join('-')
})

Given(re('場地「(.+)」每小時 (\\d+) 元，開放 (\\d{2}):00 到 (\\d{2}):00(?:，可容納 (\\d+) 人)?'), async ({ world }, venue: string, price: string, open: string, close: string, capacity?: string) => {
  check(await db.from('venues').update({
    price_per_hour: Number(price), open_hour: Number(open), close_hour: Number(close), ...(capacity && { capacity: Number(capacity) }),
  }).eq('id', world.venueId(venue)), '設定場地')
})

Given(re('管理者把「(.+)」改成每小時 (\\d+) 元'), async ({ world }, venue: string, price: string) => {
  check(await db.from('venues').update({ price_per_hour: Number(price) }).eq('id', world.venueId(venue)), '調價')
})

Given(re('管理者停用「(.+)」'), async ({ world }, venue: string) => {
  check(await db.from('venues').update({ is_active: false }).eq('id', world.venueId(venue)), '停用場地')
})

// 不經過後台畫面，直接寫進資料庫（後台的操作在 D1 測）：一筆暫停開放，加上它占住的時段
Given(re(`管理者把「(.+)」${D} ${H}～${H} 設成暫停開放`), async ({ world }, venue: string, date: string, from: string, to: string) => {
  const venueId = world.venueId(venue)
  const day = realDate(date, world.anchor)
  const closure = check(await db.from('venue_closures').insert({
    venue_id: venueId, date: day, start_hour: Number(from), end_hour: Number(to), reason: '測試：場地維修', created_by: world.userId('王經理'),
  }).select('id').single(), '建暫停開放')
  const hours = Array.from({ length: Number(to) - Number(from) }, (_, i) => Number(from) + i)
  check(await db.from('booking_slots').insert(hours.map(hour => ({ venue_id: venueId, date: day, hour, closure_id: closure.id }))), '占住暫停開放的時段')
})

// ─────────────── 誰登入了 ───────────────

Given(re(`${P}還沒登入`), async ({ world }, who: string) => {
  await world.use(who) // 新開的瀏覽器沒有任何 Cookie
})

Given(re(`${P}已登入`), async ({ world }, who: string) => {
  await world.login(who)
})

Given(re(`${P}已經完成註冊`), async ({ world }, who: string) => {
  const u = check(await db.from('users').select('name, phone').eq('id', world.userId(who)).single(), '查帳號')
  expect(u.name && u.phone).toBeTruthy()
})

When(re(`${P}用 LINE 登入(?:成功)?`), async ({ world }, who: string) => {
  const page = await world.use(who)
  await open(page, `/api/auth/dev-login?line_user_id=${PEOPLE[who as PersonName].lineUserId}&name=${encodeURIComponent(displayName(who as PersonName))}&redirect=/`)
})

Then(re(`${P}被導向 LINE 登入頁`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await expect(page).toHaveURL(/^https:\/\/access\.line\.me\/oauth2\/v2\.1\/authorize\?/)
  await expect(page.getByRole('heading', { name: 'LINE 登入（測試替身）' })).toBeVisible()
})

Then(re(`${P}還是訪客`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await expect(page.getByRole('banner').getByRole('button', { name: '登入' })).toBeVisible()
  const me = await world.api(who, 'GET', '/api/me')
  expect(me.body.state).toBe('guest')
})

/** 「繞過畫面」的後台動作被擋下時，畫面會顯示的那句話（app/pages/admin/venues.vue 的 explain） */
const BYPASS_TEXT: Record<string, string> = { CLOSURE_STARTED: '已經開始的暫停開放不能取消' }

Then(re(`${P}看到「(.+)」`), async ({ world }, who: string, text: string) => {
  // 剛「繞過畫面」做了後台動作：畫面沒有變，看 API 的回應對到的那句話
  if (world.lastBypass?.who === who) {
    expect(world.lastBypass.status).toBe(409)
    expect(BYPASS_TEXT[world.lastBypass.code ?? '']).toBe(text)
    world.lastBypass = undefined
    return
  }
  const page = (await world.actor(who)).page
  // 寫了年份的日期（2026/12/06）是情境裡的日期，換成真的日期再找（A1 禁約到期時間，12/21）
  const shown = text.replace(/\d{4}\/\d{2}\/\d{2}/g, d => realDate(d, world.anchor).replaceAll('-', '/'))
  await expect(page.getByText(shown).filter({ visible: true }).first()).toBeVisible()
})

// ─────────────── 準備預約資料（透過真的 API，跟顧客按按鈕走同一條路） ───────────────

/** 確認這個人登入著；還沒就登入（「小華剛送出預約」不用另外寫「小華已登入」） */
export async function ensureMember(world: World, who: string) {
  const me = await world.api(who, 'GET', '/api/me')
  if (me.body.state !== 'member') await world.login(who)
}

/** 設定開發模式的綠界或銀行查詢替身 */
export async function testDoubles(world: World, body: unknown) {
  const a = await world.actor('王經理') // 借一個瀏覽器的連線來送
  const r = await a.context.request.post('/api/dev/test-doubles', { data: body, failOnStatusCode: false })
  expect(r.status(), await r.text()).toBe(200)
}

/** 送出預約。成功的話記到這個人的預約清單 */
export async function submitBooking(world: World, who: string, venue: string, date: string, hour: string, hours: string, extra: Record<string, unknown> = {}) {
  const r = await world.api(who, 'POST', '/api/bookings', {
    venue_id: world.venueId(venue), date: realDate(date, world.anchor), start_hour: Number(hour), hours: Number(hours), ...extra,
  })
  if (r.status === 201) (await world.actor(who)).bookingIds.push(Number(r.body.id))
  return r
}

/** 前往付款：建一筆付款，回傳要送去綠界的表單欄位（金額、訂單編號） */
export async function startPayment(world: World, who: string, bookingId = world.lastBooking(who as PersonName)) {
  const r = await world.api(who, 'POST', `/api/bookings/${bookingId}/payments`)
  if (r.status !== 200) throw new Error(`前往付款失敗：${r.status} ${JSON.stringify(r.body)}`)
  const fields = r.body.fields as Record<string, string>
  ;(await world.actor(who)).checkouts.push(fields)
  world.lastPayer = who as PersonName
  return fields
}

/** 綠界送通知到我們的 ReturnURL（伺服器對伺服器，不帶任何人的 Cookie） */
export async function sendNotification(world: World, params: Record<string, string>) {
  const a = await world.actor('王經理') // 只是借一個瀏覽器的連線來送，通知不看 Cookie
  const r = await a.context.request.post('/api/webhooks/ecpay', { form: params, failOnStatusCode: false })
  world.lastNotification = params
  world.ecpayReplies.push(await r.text())
}

/** 這個人最近一次送去綠界的訂單，綠界回覆付款結果 */
export async function payLatest(world: World, who: string, opts: { paid?: boolean, amount?: number, badChecksum?: boolean } = {}) {
  const checkout = (await world.actor(who)).checkouts.at(-1)
  if (!checkout) throw new Error(`${who}還沒有前往付款`)
  await sendNotification(world, notification({
    tradeNo: checkout.MerchantTradeNo!, amount: opts.amount ?? Number(checkout.TotalAmount), paid: opts.paid, badChecksum: opts.badChecksum,
  }))
}

/** 把一筆預約的送出時間往前調，等於「N 分鐘前送出」。保留期限跟著往前（送出後 15 分鐘） */
async function shiftBooking(id: number, ms: number) {
  const b = check(await db.from('bookings').select('created_at, expires_at').eq('id', id).single(), '查預約時間')
  check(await db.from('bookings').update({
    created_at: new Date(Date.parse(b.created_at) - ms).toISOString(),
    expires_at: new Date(Date.parse(b.expires_at) - ms).toISOString(),
  }).eq('id', id), '調整預約時間')
}

Given(re(`${P}剛送出預約「(.+)」${D} ${H} 共 (\\d) 小時`), async ({ world }, who: string, venue: string, date: string, hour: string, hours: string) => {
  await ensureMember(world, who)
  const r = await submitBooking(world, who, venue, date, hour, hours)
  expect(r.status, JSON.stringify(r.body)).toBe(201)
})

// 「，還沒付款」只是把話說清楚（D1：期限已過的待付款），跟沒寫一樣不會前往付款
Given(re(`${P}在 (\\d+) 分(?:鐘)?(?: ?(\\d+) 秒)?前送出預約「(.+)」${D} ${H} 共 (\\d) 小時(，當時有前往付款|，還沒付款)?`), async ({ world }, who: string, min: string, sec: string | undefined, venue: string, date: string, hour: string, hours: string, paid?: string) => {
  await ensureMember(world, who)
  const ms = (Number(min) * 60 + Number(sec ?? 0)) * 1000 + CLOCK_MARGIN_MS
  // 模擬「N 分鐘前」那一刻送出：那時還沒過期、只是被前面的步驟往前調而現在過期的待付款，送出時不能被當成逾時
  // （送出預約前會先處理自己過期的待付款，migration 010）。送出前先把它們的期限暫時往後延，送完再改回來
  const at = new Date(Date.now() - ms).toISOString()
  const held = check(await db.from('bookings').select('id, expires_at').eq('user_id', world.userId(who)).eq('status', 'pending')
    .gt('expires_at', at).lte('expires_at', new Date().toISOString()), '查待付款')
  for (const b of held) check(await db.from('bookings').update({ expires_at: new Date(Date.now() + 3600e3).toISOString() }).eq('id', b.id), '暫時延後期限')
  const r = await submitBooking(world, who, venue, date, hour, hours)
  for (const b of held) check(await db.from('bookings').update({ expires_at: b.expires_at }).eq('id', b.id), '改回期限')
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  if (paid === '，當時有前往付款') await startPayment(world, who)
  await shiftBooking(Number(r.body.id), ms)
})

Given(re(`${P}送出預約「(.+)」${D} ${H} 共 (\\d) 小時，保留只剩 (\\d+) 秒`), async ({ world }, who: string, venue: string, date: string, hour: string, hours: string, left: string) => {
  await ensureMember(world, who)
  const r = await submitBooking(world, who, venue, date, hour, hours)
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  await shiftBooking(Number(r.body.id), (15 * 60 - Number(left)) * 1000)
})

Given(re(`${P}已付款預約「(.+)」${D} ${H} 共 (\\d) 小時`), async ({ world }, who: string, venue: string, date: string, hour: string, hours: string) => {
  await ensureMember(world, who)
  const r = await submitBooking(world, who, venue, date, hour, hours)
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  await startPayment(world, who)
  await payLatest(world, who)
  expect(world.ecpayReplies.at(-1)).toBe('1|OK')
})

Given(re(`${P}已前往付款`), async ({ world }, who: string) => {
  await startPayment(world, who)
})

Given(re(`${P}被停權，原因「(.+)」`), async ({ world }, who: string, reason: string) => {
  check(await db.from('users').update({ suspended_at: new Date().toISOString(), suspend_reason: reason }).eq('id', world.userId(who)), '停權')
})

// 寫到幾點幾分的（A1「被禁約到 2026/12/06 14:15」）：畫面上會照這個時間顯示，原因是未付款
Given(re(`${P}被禁約到 ${D} (\\d{1,2}):(\\d{2})`), async ({ world }, who: string, date: string, hour: string, minute: string) => {
  check(await db.from('users').update({ banned_until: taipeiTime(realDate(date, world.anchor), Number(hour), Number(minute)).toISOString(), ban_reason: 'unpaid' }).eq('id', world.userId(who)), '禁約')
})

Given(re(`${P}被禁約到 ${D}`), async ({ world }, who: string, date: string) => {
  // 用那天中午，畫面上換成日期時不會因為時區差一天
  check(await db.from('users').update({ banned_until: taipeiTime(realDate(date, world.anchor), 12).toISOString() }).eq('id', world.userId(who)), '禁約')
})

// 不等正式排程（它會跳過測試帳號），直接呼叫排程會呼叫的資料庫函式（E1）
Given(re(`排程已經把${P}的預約改成「已失效」`), async ({ world }, who: string) => {
  check(await db.rpc('expire_booking', { p_booking_id: world.lastBooking(who as PersonName) }), '釋放逾時預約')
  const b = check(await db.from('bookings').select('status').eq('id', world.lastBooking(who as PersonName)).single(), '查預約')
  expect(b.status).toBe('expired')
})

// 取消待付款的預約（C2 R1），跟顧客按「確認取消」打同一支 API
Given(re(`${P}取消了這筆預約`), async ({ world }, who: string) => {
  const r = await world.api(who, 'POST', `/api/bookings/${world.lastBooking(who as PersonName)}/cancel`, {})
  expect(r.status, JSON.stringify(r.body)).toBe(200)
})

// ─────────────── 繞過畫面直接呼叫 API（有人改了送出的資料、同時送出） ───────────────

When(re(`${P}繞過畫面，直接送出「(.+)」${D} ${H} 共 (\\d) 小時(?:，金額改成 \\$(\\d+))?`), async ({ world }, who: string, venue: string, date: string, hour: string, hours: string, amount?: string) => {
  await ensureMember(world, who)
  await submitBooking(world, who, venue, date, hour, hours, amount ? { amount: Number(amount) } : {})
})

When(re(`${P}和${P}同時送出「(.+)」${D} ${H} 共 (\\d) 小時`), async ({ world }, a: string, b: string, venue: string, date: string, hour: string, hours: string) => {
  await ensureMember(world, a)
  await ensureMember(world, b)
  const rs = await Promise.all([a, b].map(who => submitBooking(world, who, venue, date, hour, hours)))
  world.together = rs.map(r => ({ who: r.who, status: r.status, code: (r.body.data as { code?: string } | undefined)?.code }))
})

Then(re('只有一個人預約成功，另一個人的原因是「(.+)」'), async ({ world }, reason: string) => {
  expect(world.together.filter(r => r.status === 201)).toHaveLength(1)
  const loser = world.together.find(r => r.status !== 201)
  expect(loser?.code).toBe(REASONS[reason]?.code)
})

/** 拒絕的原因 → 錯誤代碼與狀態碼（04 第三章（一）4） */
export const REASONS: Record<string, { code: string, status: number }> = {
  時段不能預約: { code: 'SLOT_NOT_BOOKABLE', status: 422 },
  時段已被保留: { code: 'SLOT_TAKEN', status: 409 },
  '待付款已有 2 筆': { code: 'PENDING_LIMIT', status: 409 },
  還沒完成註冊: { code: 'ONBOARDING_REQUIRED', status: 403 },
  付款期限快到了: { code: 'PAYMENT_WINDOW_CLOSED', status: 422 },
  不是管理者: { code: 'FORBIDDEN', status: 403 },
  '開場前 15 分鐘內不能取消': { code: 'CANCEL_WINDOW_CLOSED', status: 422 },
  退款帳戶不對: { code: 'INVALID_BANK_ACCOUNT', status: 422 },
  現在的狀態不能這樣做: { code: 'INVALID_STATE', status: 409 },
  帳號禁約中: { code: 'BANNED', status: 403 },
  帳號已被停權: { code: 'SUSPENDED', status: 403 },
  不能停權管理者: { code: 'CANNOT_SUSPEND_ADMIN', status: 409 },
  找不到這個場地: { code: 'NOT_FOUND', status: 404 },
}

Then(re('(?:預約)?被拒絕，原因是「(.+)」'), async ({ world }, reason: string) => {
  const expected = REASONS[reason]
  if (!expected) throw new Error(`步驟沒定義這個原因：${reason}`)
  expect(world.lastApi?.status).toBe(expected.status)
  expect((world.lastApi?.body.data as { code?: string } | undefined)?.code).toBe(expected.code)
})

// Cucumber 只把最外層的 () 當成參數：外面用 (?: ) 不算一組，裡面兩組才是參數
Then(re('預約成功，(?:狀態是「(.+)」|金額是 \\$(\\d+))'), async ({ world }, status?: string, amount?: string) => {
  expect(world.lastApi?.status, JSON.stringify(world.lastApi?.body)).toBe(201)
  const b = check(await db.from('bookings').select('status, amount').eq('id', Number(world.lastApi!.body.id)).single(), '查預約')
  if (status) expect(b.status).toBe(BOOKING_STATUS[status])
  if (amount) {
    expect(world.lastApi?.body.amount).toBe(Number(amount))
    expect(b.amount).toBe(Number(amount))
  }
})

Then(re(`「(.+)」${D} ${H} 沒有被保留`), async ({ world }, venue: string, date: string, hour: string) => {
  const rows = check(await db.from('booking_slots').select('hour').eq('venue_id', world.venueId(venue)).eq('date', realDate(date, world.anchor)).eq('hour', Number(hour)), '查時段')
  expect(rows).toHaveLength(0)
})

// ─────────────── 檢查資料庫裡的狀態 ───────────────

Then(re(`${P}的預約狀態(?:還)?是「(.+)」`), async ({ world }, who: string, status: string) => {
  const code = BOOKING_STATUS[status]
  if (!code) throw new Error(`沒有這個預約狀態：${status}`)
  await expect.poll(async () => check(await db.from('bookings').select('status').eq('id', world.lastBooking(who as PersonName)).single(), '查預約').status).toBe(code)
})

Then(re(`${P}的未付款次數是 (\\d+)`), async ({ world }, who: string, n: string) => {
  await expect.poll(async () => check(await db.from('users').select('unpaid_count').eq('id', world.userId(who)).single(), '查帳號').unpaid_count).toBe(Number(n))
})
