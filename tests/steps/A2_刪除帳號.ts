// A2 刪除帳號（features/A2_刪除帳號.feature）
//
// 「過了 30 天」「2026/12/06 的每日排程」沒辦法真的等，所以「時間往後走」：
//   把這個情境的帳號上跟時間有關的欄位（申請刪除、刪除、停權的時間、禁約到期）往前調那麼多天，
//   情境的「今天」（World.anchor）往後移那麼多天。之後情境裡寫的日期照新的今天換算，跟調過的欄位對得上。
// 排程用 purge_deleted_accounts(那個帳號)：只處理這個情境的帳號，不會動到正式資料庫裡真的申請刪除的人。
import { expect, type Page } from '@playwright/test'
import { Given, Then, When, type World } from './fixtures'
import { BOOKING_STATUS, D, H, P, ensureMember } from './共用'
import { PEOPLE, check, db, displayName, type PersonName } from './support/db'
import { parseScenarioDate, realDate } from './support/dates'
import { open, waitHydrated } from './support/ui'
import { deletionDueDate } from '../../shared/utils/accountDeletion'
import { maskName } from '../../shared/utils/mask'
import type { AdminPayments, AdminRefunds, AdminUserDetail, AdminUsers } from '../../shared/types/admin'

const re = (s: string) => new RegExp(`^${s}$`)
const DAY = 24 * 3600e3
const HOUR = 3600e3

/** 同一個 LINE 回來建新帳號之前，舊帳號的編號（「系統不再保留雜湊值」要看舊帳號） */
const formerIds = new WeakMap<World, Map<string, number>>()
const oldIdOf = (world: World, who: string) => formerIds.get(world)?.get(who) ?? world.userId(who)
/** 「那筆預約」「那筆付款」「那筆退款」 */
const lastRows = new WeakMap<World, { booking?: number, receipt?: string, refund?: number }>()
const rows = (world: World) => {
  if (!lastRows.has(world)) lastRows.set(world, {})
  return lastRows.get(world)!
}

/** 這個情境的所有帳號（含已經換成新帳號的舊帳號） */
function allUserIds(world: World): number[] {
  return [...new Set([...world.users.values(), ...(formerIds.get(world)?.values() ?? [])])]
}

/** 時間往後走 days 天（見檔頭） */
async function travel(world: World, days: number): Promise<void> {
  if (days === 0) return
  const cols = ['deletion_requested_at', 'deleted_at', 'suspended_at', 'banned_until'] as const
  const users = check(await db.from('users').select('id, deletion_requested_at, deleted_at, suspended_at, banned_until').in('id', allUserIds(world)), '查帳號的時間')
  for (const u of users) {
    const patch: Record<string, string> = {}
    for (const c of cols) if (u[c]) patch[c] = new Date(Date.parse(u[c]!) - days * DAY).toISOString()
    if (Object.keys(patch).length) check(await db.from('users').update(patch).eq('id', u.id), '調整帳號的時間')
  }
  world.anchor = new Date(Date.parse(`${world.anchor}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)
}

async function travelTo(world: World, date: string): Promise<void> {
  const target = parseScenarioDate(date, world.anchor)
  await travel(world, Math.round((Date.parse(`${target}T00:00:00Z`) - Date.parse(`${world.anchor}T00:00:00Z`)) / DAY))
}

/** 每日排程（migration 024）：只清這個情境的帳號 */
async function runPurge(world: World): Promise<void> {
  for (const id of allUserIds(world)) check(await db.rpc('purge_deleted_accounts', { p_user_id: id }), '每日排程清空個資')
}

async function userRow(id: number) {
  return check(await db.from('users').select('name, phone, line_user_id, line_display_name, deletion_requested_at, deleted_at, line_id_hash, token_version').eq('id', id).single(), '查帳號')
}

/** 用跟顧客按按鈕同一支 API 申請刪除 */
async function requestDeletion(world: World, who: string): Promise<void> {
  await ensureMember(world, who)
  const r = await world.api(who, 'DELETE', '/api/me')
  expect(r.status, JSON.stringify(r.body)).toBe(200)
}

// ─────────────── 準備資料 ───────────────

Given(re('今天是 (\\d{4}/\\d{1,2}/\\d{1,2})（.），現在時間是 (\\d{2}):(\\d{2})'), async ({ world }, date: string, _hour: string, _minute: string) => {
  // 分鐘不影響刪除帳號的規則（照台灣日期算），只用日期
  world.anchor = parseScenarioDate(date, world.anchor)
})

// 背景之後才寫的「今天是 ＿」：時間往後走到那天
Given(re('今天是 (\\d{4}/\\d{1,2}/\\d{1,2})'), async ({ world }, date: string) => {
  await travelTo(world, date)
})

let tradeSeq = 0
/** 一筆付款（退款要連著付款）。訂單編號只能英數字、最多 20 碼 */
async function insertPayment(bookingId: number, opts: { status: 'paid' | 'refunded', receiptName?: string } = { status: 'paid' }) {
  const no = `TA2${Date.now().toString(36)}${(tradeSeq++).toString(36)}`.slice(0, 20)
  const receipt = `R${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-9${String(Date.now() % 1000).padStart(3, '0')}${tradeSeq}`
  return check(await db.from('payments').insert({
    booking_id: bookingId, merchant_trade_no: no, amount: 300, status: opts.status, paid_at: new Date(Date.now() - HOUR).toISOString(),
    payment_type: 'Credit_CreditCard', receipt_no: receipt, receipt_customer_name: opts.receiptName ?? null,
  }).select('id, receipt_no').single(), '建付款')
}

/** 直接寫一筆預約（場次已經過去、退款中的狀態沒辦法用畫面建） */
async function insertBooking(world: World, who: string, status: string, venue: string, date: string, hour: number): Promise<number> {
  const code = BOOKING_STATUS[status] ?? status
  const created = code === 'pending' ? Date.now() : Date.now() - HOUR
  const row = check(await db.from('bookings').insert({
    user_id: world.userId(who), venue_id: world.venueId(venue), date: realDate(date, world.anchor), start_hour: hour, hours: 1,
    price_per_hour: 300, amount: 300, status: code,
    created_at: new Date(created).toISOString(), expires_at: new Date(created + 15 * 60e3).toISOString(),
    ...(['paid', 'cancelling', 'refund_pending', 'payment_confirming'].includes(code) && { paid_at: new Date(created).toISOString() }),
    ...(code === 'cancelled' && { cancelled_at: new Date(created).toISOString(), cancelled_by: 'customer' }),
    ...(code === 'cancelling' && { cancelled_at: new Date(created).toISOString(), cancelled_by: 'customer' }),
  }).select('id').single(), '建預約')
  ;(await world.actor(who)).bookingIds.push(row.id)
  rows(world).booking = row.id
  return row.id
}

/** 已取消、有一筆退款：取消中＋退款（處理中、確認中、失敗），或已取消＋退款成功 */
async function insertRefund(world: World, who: string, venue: string, date: string, hour: number, status: 'processing' | 'confirming' | 'failed' | 'succeeded') {
  const bookingId = await insertBooking(world, who, status === 'succeeded' ? '已取消' : '取消中', venue, date, hour)
  const payment = await insertPayment(bookingId, { status: status === 'succeeded' ? 'refunded' : 'paid' })
  const refund = check(await db.from('refunds').insert({
    booking_id: bookingId, payment_id: payment.id, amount: 300, reason: 'customer_cancel', bank_code: '012', account_masked: '123＊＊＊＊89012',
    status, ...(status === 'failed' && { failure_reason: 'invalid_account' }),
    ...(status === 'succeeded' && { succeeded_at: new Date().toISOString() }),
    ...(status === 'confirming' && { confirming_since: new Date().toISOString() }),
  }).select('id').single(), '建退款')
  rows(world).refund = refund.id
}

const SITUATION: Record<string, (world: World, who: string, venue: string, date: string, hour: number) => Promise<unknown>> = {
  待付款: (w, p, v, d, h) => insertBooking(w, p, '待付款', v, d, h),
  付款確認中: (w, p, v, d, h) => insertBooking(w, p, '付款確認中', v, d, h),
  '已付款，場次還沒結束': (w, p, v, d, h) => insertBooking(w, p, '已付款', v, d, h),
  '已取消，退款處理中': (w, p, v, d, h) => insertRefund(w, p, v, d, h, 'processing'),
  '已取消，退款確認中': (w, p, v, d, h) => insertRefund(w, p, v, d, h, 'confirming'),
  '已取消，退款失敗等他修改帳戶': (w, p, v, d, h) => insertRefund(w, p, v, d, h, 'failed'),
  '待退款，還沒填退款帳戶': (w, p, v, d, h) => insertBooking(w, p, '待退款', v, d, h),
}

Given(re(`${P}有一筆預約「(.+)」${D} ${H}，(.+)`), async ({ world }, who: string, venue: string, date: string, hour: string, situation: string) => {
  const make = SITUATION[situation]
  if (!make) throw new Error(`步驟沒定義這個狀況：${situation}`)
  await make(world, who, venue, date, Number(hour))
})

Given(re(`${P}的預約都已經結束或取消，退款都已成功`), async ({ world }, who: string) => {
  const yesterday = new Date(Date.parse(`${world.anchor}T00:00:00Z`) - DAY).toISOString().slice(0, 10)
  await insertBooking(world, who, '已付款', 'A 羽球場', yesterday, 18)
  await insertRefund(world, who, 'A 羽球場', '11/10', 18, 'succeeded')
})

Given(re(`${P}可以刪除帳號(，正在看確認視窗)?`), async ({ world }, who: string, watching?: string) => {
  // 情境開始時沒有任何預約，本來就可以刪
  const r = await world.api(who, 'GET', '/api/me/deletion')
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  expect(r.body.items).toEqual([])
  if (watching) await pressDelete(world, who)
})

Given(re(`${P}在 ${D} (\\d{2}):(\\d{2}) 申請刪除帳號(?:，期間沒有再登入)?`), async ({ world }, who: string, date: string, _hour: string, _minute: string) => {
  await travelTo(world, date)
  await requestDeletion(world, who)
})

Given(re(`${P}的帳號已在 ${D} 刪除`), async ({ world }, who: string, date: string) => {
  await deleteAccountOn(world, who, date)
})

Given(re(`${P}被禁約到 ${D} (\\d{1,2}):(\\d{2})，帳號已在 ${D} 刪除`), async ({ world }, who: string, until: string, hour: string, minute: string, date: string) => {
  check(await db.from('users').update({
    banned_until: new Date(`${realDate(until, world.anchor)}T${hour.padStart(2, '0')}:${minute}:00+08:00`).toISOString(), ban_reason: 'unpaid',
  }).eq('id', world.userId(who)), '禁約')
  await deleteAccountOn(world, who, date)
  // 禁約中刪除：雜湊值要留著
  expect((await userRow(world.userId(who))).line_id_hash).toBeTruthy()
})

/** 申請刪除（如果還沒），時間走到那天，跑每日排程，確認真的清空了 */
async function deleteAccountOn(world: World, who: string, date: string) {
  const before = await userRow(world.userId(who))
  if (!before.deletion_requested_at) {
    // 從申請那天算 30 天：先退回 30 天前申請，再走到刪除那天
    const target = parseScenarioDate(date, world.anchor)
    const back = Math.round((Date.parse(`${target}T00:00:00Z`) - Date.parse(`${world.anchor}T00:00:00Z`)) / DAY) - 30
    await travel(world, back)
    await requestDeletion(world, who)
  }
  await travelTo(world, date)
  await runPurge(world)
  expect((await userRow(world.userId(who))).deleted_at, '帳號應該已經刪除').toBeTruthy()
}

Given(re(`${P}申請前取消的預約，在申請後才收到綠界的付款成功通知，變成「待退款」`), async ({ world }, who: string) => {
  // 綠界的通知怎麼把已取消的預約變成待退款，C1-2 已經測過；這裡只要有一筆待退款
  await insertBooking(world, who, '待退款', 'A 羽球場', '11/10', 18)
})

Given(re(`${P}有一筆「待退款」的預約，滿 30 天時個資沒有被清空`), async ({ world }, who: string) => {
  await insertBooking(world, who, '待退款', 'A 羽球場', '11/10', 18)
  await travel(world, 30)
  await runPurge(world)
  expect((await userRow(world.userId(who))).name).toBeTruthy()
})

When('那筆預約的退款成功', async ({ world }) => {
  const id = rows(world).booking
  if (!id) throw new Error('還沒有「那筆預約」')
  check(await db.from('bookings').update({ status: 'cancelled', cancelled_at: new Date().toISOString(), cancelled_by: 'customer' }).eq('id', id), '退款成功')
})

Given(re(`${P}之前付款預約「(.+)」${D} ${H}，收據上的姓名是「(.+)」`), async ({ world }, who: string, venue: string, date: string, hour: string, name: string) => {
  const id = await insertBooking(world, who, '已付款', venue, date, Number(hour))
  rows(world).receipt = (await insertPayment(id, { status: 'paid', receiptName: name })).receipt_no!
})

Given(re(`${P}之前的退款記錄存了台北富邦 012 的帳號`), async ({ world }, who: string) => {
  await insertRefund(world, who, 'A 羽球場', '11/01', 18, 'succeeded')
})

// ─────────────── 個人資料頁的操作 ───────────────

const dialog = (page: Page) => page.getByTestId('confirm-dialog')

async function pressDelete(world: World, who: string): Promise<Page> {
  const page = await world.use(who)
  await open(page, '/my/profile')
  await expect(page.getByRole('heading', { level: 1, name: '個人資料' })).toBeVisible()
  await waitHydrated(page)
  await page.getByRole('button', { name: '刪除帳號', exact: true }).click()
  return page
}

When(re(`${P}(?:在個人資料頁)?按「刪除帳號」`), async ({ world }, who: string) => {
  await pressDelete(world, who)
})

Then(re(`${P}不能刪除帳號`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await expect(page.getByTestId('deletion-blocked')).toBeVisible()
  await expect(dialog(page)).toHaveCount(0)
  expect((await userRow(world.userId(who))).deletion_requested_at).toBeNull()
})

Then(re(`${P}看到要先處理的項目「(.+) (\\d{1,2}/\\d{1,2}) (\\d{2}:\\d{2})（(.+)）」`), async ({ world }, who: string, venue: string, date: string, time: string, label: string) => {
  const [, m, d] = realDate(date, world.anchor).split('-')
  await expect((await world.actor(who)).page.getByTestId('deletion-blocked')).toContainText(`${venue} ${m}/${d} ${time}（${label}）`)
})

Then(re(`${P}看到刪除前的確認視窗`), async ({ world }, who: string) => {
  const box = dialog((await world.actor(who)).page)
  await expect(box).toBeVisible()
  await expect(box.getByRole('heading', { name: '確定要刪除帳號嗎？' })).toBeVisible()
})

Then(re('確認視窗說明「(.+)」'), async ({ world }, text: string) => {
  await expect(dialog(world.page)).toContainText(text)
})

When(re(`${P}按「取消」`), async ({ world }, who: string) => {
  await dialog((await world.actor(who)).page).getByRole('button', { name: '取消' }).click()
})

Then(re(`${P}的帳號沒有任何改變`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await expect(dialog(page)).toHaveCount(0)
  const u = await userRow(world.userId(who))
  expect(u.deletion_requested_at).toBeNull()
  expect(u.token_version).toBe(0)
  expect((await world.api(who, 'GET', '/api/me')).body.state).toBe('member')
})

// ─────────────── 登出所有裝置 ───────────────

const otherDevices = new WeakMap<World, import('@playwright/test').BrowserContext>()

Given(re(`${P}同時在手機和電腦登入`), async ({ world }, who: string) => {
  await ensureMember(world, who) // 手機：情境的主要瀏覽器
  otherDevices.set(world, await world.otherDevice(who)) // 電腦
})

When(re(`${P}在手機上確認刪除帳號`), async ({ world }, who: string) => {
  const page = await pressDelete(world, who)
  await dialog(page).getByRole('button', { name: '確認刪除' }).click()
})

Then(re(`${P}的手機回到首頁，已登出`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('banner').getByRole('button', { name: '登入' })).toBeVisible()
  expect((await world.api(who, 'GET', '/api/me')).body.state).toBe('guest')
})

Then(re(`${P}在電腦上的下一個操作被要求重新登入`), async ({ world }, _who: string) => {
  const pc = otherDevices.get(world)
  if (!pc) throw new Error('還沒有另一台裝置')
  const me = await pc.request.get('/api/me')
  expect((await me.json()).state).toBe('guest')
  const r = await pc.request.get('/api/me/deletion', { failOnStatusCode: false })
  expect(r.status()).toBe(401)
})

Then(re(`${P}的帳號狀態是「刪除申請中」，預定 ${D} 刪除`), async ({ world }, who: string, date: string) => {
  const u = await userRow(world.userId(who))
  expect(u.deletion_requested_at).toBeTruthy()
  expect(u.deleted_at).toBeNull()
  expect(deletionDueDate(u.deletion_requested_at!)).toBe(realDate(date, world.anchor))
})

// ─────────────── 反悔期內再登入 ───────────────

Then(re(`${P}的刪除申請被取消`), async ({ world }, who: string) => {
  const u = await userRow(world.userId(who))
  expect(u.deletion_requested_at).toBeNull()
  expect(u.line_id_hash).toBeNull()
})

Then(re(`${P}看得到以前的預約和收據`), async ({ world }, who: string) => {
  expect((await world.api(who, 'GET', '/api/me')).body.state).toBe('member')
  const page = await world.use(who)
  // 情境先建好的那一筆：「已完成」列表找得到，收據打得開、編號一樣
  const { booking, receipt } = rows(world)
  if (!booking || !receipt) throw new Error('情境要先有「之前付款預約…」')
  await open(page, '/my/bookings?section=done')
  await expect(page.locator(`a[href="/my/bookings/${booking}"]`).first()).toBeVisible()
  await open(page, `/my/bookings/${booking}/receipt`)
  await expect(page.getByRole('heading', { level: 1, name: '付款收據' })).toBeVisible()
  await expect(page.getByText(receipt).first()).toBeVisible()
})

// ─────────────── 每日排程 ───────────────

When(re(`(?:${D} 的|隔天的)每日排程執行`), async ({ world }, date?: string) => {
  if (date) await travelTo(world, date)
  else await travel(world, 1)
  await runPurge(world)
})

Then(re(`${P}的姓名、電話、LINE 資料(被清空|還在)`), async ({ world }, who: string, result: string) => {
  const u = await userRow(world.userId(who))
  if (result === '被清空') {
    expect(u).toMatchObject({ name: null, phone: null, line_user_id: null, line_display_name: null })
    expect(u.deleted_at).toBeTruthy()
  }
  else {
    expect(u.name).toBe(who)
    expect(u.line_user_id).toBe(PEOPLE[who as PersonName].lineUserId)
    expect(u.deleted_at).toBeNull()
  }
})

/** 王經理打開某位會員的資料 */
async function adminDetail(world: World, member: string): Promise<{ page: Page, detail: AdminUserDetail }> {
  await ensureMember(world, '王經理')
  const page = await world.use('王經理')
  const id = oldIdOf(world, member)
  await open(page, `/admin/users?id=${id}`)
  await waitHydrated(page)
  const r = await world.api('王經理', 'GET', `/api/admin/users/${id}`)
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  return { page, detail: r.body as unknown as AdminUserDetail }
}

When(re(`(?:管理者)?${P}在會員管理查詢${P}`), async ({ world }, _admin: string, member: string) => {
  await adminDetail(world, member)
})

Then(re(`${P}看到「刪除申請中」，預定刪除日 ${D}`), async ({ world }, _admin: string, date: string) => {
  const page = world.page
  const day = realDate(date, world.anchor).replaceAll('-', '/')
  // 只找看得見的：會員管理的「狀態」下拉選單裡也有「刪除申請中」這個選項（12/22）
  await expect(page.getByText('刪除申請中', { exact: true }).filter({ visible: true }).first()).toBeVisible()
  await expect(page.getByText(day).first()).toBeVisible()
})

Then('管理者在會員管理只看到「已刪除帳號」與刪除日期，查不到姓名電話', async ({ world }) => {
  const { page, detail } = await adminDetail(world, '小明')
  expect(detail).toMatchObject({ name: '', phone: '', state: 'deleted' })
  expect(detail.deletion_date).toBeTruthy()
  await expect(page.getByRole('heading', { name: '已刪除帳號', exact: true })).toBeVisible()
  await expect(page.getByText('刪除日期')).toBeVisible()
  // 用原本的電話、姓名都查不到這個帳號
  for (const q of [PEOPLE.小明.phone, '小明']) {
    const r = await world.api('王經理', 'GET', `/api/admin/users?q=${encodeURIComponent(q)}`)
    expect((r.body as unknown as AdminUsers).items.map(i => i.id)).not.toContain(oldIdOf(world, '小明'))
  }
})

Then(re(`管理者在會員管理看到${P}標示「(.+)」`), async ({ world }, member: string, text: string) => {
  const { page, detail } = await adminDetail(world, member)
  expect(detail.deletion_on_hold).toBe(true)
  await expect(page.getByText(text)).toBeVisible()
})

// ─────────────── 刪除後的收據、退款記錄 ───────────────

When(re(`(?:管理者)?${P}查看那筆付款記錄`), async ({ world }, _who: string) => {
  await ensureMember(world, '王經理')
})

Then(re('收據上的姓名還是「(.+)」'), async ({ world }, name: string) => {
  const receipt = rows(world).receipt
  if (!receipt) throw new Error('還沒有「那筆付款」')
  const p = check(await db.from('payments').select('receipt_customer_name').eq('receipt_no', receipt).single(), '查付款')
  expect(p.receipt_customer_name).toBe(name)
  // 後台付款記錄：顧客是「已刪除帳號」，收據上的姓名照樣列出來（列表遮罩）
  const r = await world.api('王經理', 'GET', `/api/admin/payments?q=${receipt}`)
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const item = (r.body as unknown as AdminPayments).items.find(i => i.receipt_no === receipt)
  expect(item, '後台付款記錄查得到這筆').toBeTruthy()
  expect(item!.customer).toBe('已刪除帳號')
  expect(item!.receipt_name).toBe(maskName(name))
})

Then(re('那筆退款記錄的帳號照樣保存，畫面只顯示「(.+)」'), async ({ world }, shown: string) => {
  const id = rows(world).refund
  if (!id) throw new Error('還沒有「那筆退款」')
  const masked = shown.split(/\s+/).at(-1)!
  const f = check(await db.from('refunds').select('bank_code, account_masked').eq('id', id).single(), '查退款')
  expect(f).toEqual({ bank_code: '012', account_masked: masked })
  await ensureMember(world, '王經理')
  const r = await world.api('王經理', 'GET', '/api/admin/refunds?status=succeeded')
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const item = (r.body as unknown as AdminRefunds).items.find(i => i.id === id)
  expect(item, '後台退款記錄查得到這筆').toBeTruthy()
  expect(item!.account_masked).toBe(masked)
  expect(item!.customer).toBe('已刪除帳號')
})

// ─────────────── 用同一個 LINE 回來 ───────────────

async function lineLogin(world: World, who: string, date: string): Promise<Page> {
  await travelTo(world, date)
  const page = await world.use(who)
  await page.context().clearCookies()
  await open(page, `/api/auth/dev-login?line_user_id=${PEOPLE[who as PersonName].lineUserId}&name=${encodeURIComponent(displayName(who as PersonName))}&redirect=/`)
  return page
}

When(re(`${P}在 ${D} 用同一個 LINE 登入`), async ({ world }, who: string, date: string) => {
  await lineLogin(world, who, date)
})

When(re(`${P}在 ${D} 用同一個 LINE 登入並完成第一次登入`), async ({ world }, who: string, date: string) => {
  const page = await lineLogin(world, who, date)
  await finishOnboarding(world, who)
  await open(page, '/')
  await waitHydrated(page)
})

/** 完成第一次登入（同意、填姓名電話），之後「小明」指的是新帳號 */
async function finishOnboarding(world: World, who: string) {
  const r = await world.api(who, 'PUT', '/api/me/profile', { agree: true, name: who, phone: PEOPLE[who as PersonName].phone })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  if (!formerIds.has(world)) formerIds.set(world, new Map())
  formerIds.get(world)!.set(who, world.userId(who))
  world.users.set(who, Number(r.body.id))
}

Then(re(`${P}要重新走第一次登入流程`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await expect(page).toHaveURL(/\/welcome/)
  expect((await world.api(who, 'GET', '/api/me')).body.state).toBe('onboarding')
})

Then(re(`${P}看不到以前的預約`), async ({ world }, who: string) => {
  await finishOnboarding(world, who)
  expect(world.userId(who)).not.toBe(oldIdOf(world, who))
  const r = await world.api(who, 'GET', '/api/bookings')
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  expect(r.body.items).toEqual([])
})

Then(re(`系統不再保留${P} LINE 帳號編號的雜湊值`), async ({ world }, who: string) => {
  expect((await userRow(oldIdOf(world, who))).line_id_hash).toBeNull()
})

Then(re('提示裡有到「(付／退款|我的預約)」的連結'), async ({ world }, name: string) => {
  const links = world.page.getByTestId('deletion-blocked').getByRole('link')
  await expect(links).toHaveText([`到「${name}」處理`])
  await expect(links).toHaveAttribute('href', name === '我的預約' ? '/my/bookings' : '/my/payments')
})
