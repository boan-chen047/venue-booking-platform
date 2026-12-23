// C2 取消預約、C3 退款帳戶、C4 退款與退款收據（features/C2_取消預約.feature、C3_退款帳戶.feature、C4_退款與退款收據.feature）
import { expect, type Page } from '@playwright/test'
import type { DataTable } from 'playwright-bdd'
import { Given, Then, When, type World } from './fixtures'
import { D, H, P, ensureMember, payLatest, startPayment, submitBooking } from './共用'
import { check, db, type PersonName } from './support/db'
import { realDate, taipeiTime } from './support/dates'
import { open, visibleAction } from './support/ui'
import { todayTaipei } from '../../shared/utils/slot'

const re = (s: string) => new RegExp(`^${s}$`)
// 用 [0-9] 不用 \d：Cucumber 會把 (\d+) 當成整數轉型，帳號變成數字、開頭的 0 不見（A1 的手機號碼也一樣）
const ACCOUNT = '「([0-9]{3})」「([0-9]+)」'

/** 畫面上的退款狀態、失敗原因、退款原因 → 資料庫的代碼 */
const REFUND_STATUS: Record<string, string> = { 處理中: 'processing', 確認中: 'confirming', 退款成功: 'succeeded', 退款失敗: 'failed' }
const FAILURE: Record<string, string | null> = { '': null, 帳號有誤: 'invalid_account', 沒轉出去: 'not_transferred', '重轉 3 次失敗': 'retry_limit' }
const REASON: Record<string, string> = { 顧客取消: 'customer_cancel', 期限過後才付款: 'late_payment' }

/** 這筆預約的所有退款，由舊到新 */
async function refundsOf(world: World, who: string) {
  return check(await db.from('refunds')
    .select('id, status, failure_reason, amount, reason, refund_receipt_no, account_masked, account_no')
    .eq('booking_id', world.lastBooking(who as PersonName)).order('id'), '查退款')
}

// ─────────────── 準備資料 ───────────────

// 已經開場的預約沒辦法用送出預約的方式建出來，直接寫進資料庫。用現在這個整點開場：一定已經過了取消期限
Given(re(`${P}有一筆「已付款」的預約「(.+)」，今天這個小時開場`), async ({ world }, who: string, venue: string) => {
  const hour = Number(new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei', hour: 'numeric', hourCycle: 'h23' }))
  const created = new Date(Date.now() - 2 * 3600e3)
  const row = check(await db.from('bookings').insert({
    user_id: world.userId(who), venue_id: world.venueId(venue), date: todayTaipei(), start_hour: hour, hours: 1,
    price_per_hour: 300, amount: 300, status: 'paid',
    created_at: created.toISOString(), expires_at: new Date(created.getTime() + 15 * 60e3).toISOString(), paid_at: created.toISOString(),
  }).select('id').single(), '建預約')
  // 真的已付款預約一定有一筆成立用的已付款付款（021 起取消時先找它，再判斷取消期限）；這裡一起建，資料才跟真的一樣
  check(await db.from('payments').insert({
    booking_id: row.id, merchant_trade_no: `BDD${row.id}T${Date.now() % 1e9}`, amount: 300, status: 'paid', paid_at: created.toISOString(),
  }), '建付款')
  ;(await world.actor(who)).bookingIds.push(row.id)
})

Given(re(`${P}取消已付款的預約「(.+)」${D} ${H}，退款因為帳號有誤而失敗`), async ({ world }, who: string, venue: string, date: string, hour: string) => {
  await ensureMember(world, who)
  expect((await submitBooking(world, who, venue, date, hour, '1')).status).toBe(201)
  await startPayment(world, who)
  await payLatest(world, who)
  const r = await world.api(who, 'POST', `/api/bookings/${world.lastBooking(who as PersonName)}/cancel`, { bank_code: '012', account_no: '123456789000' })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  expect(r.body.refund).toBe('failed')
})

// ─────────────── 畫面上的操作 ───────────────

async function fillAccount(page: Page, bank: string, account: string) {
  await page.locator('#bank').fill(bank)
  await page.getByRole('listbox').getByRole('option', { name: new RegExp(`^${bank}`) }).click()
  await page.locator('#account').fill(account)
  await page.locator('#account').blur() // 離開欄位才檢查位數
}

When(re(`${P}在銀行欄位打「(.+)」`), async ({ world }, who: string, text: string) => {
  await (await world.actor(who)).page.locator('#bank').fill(text)
})

When(re(`${P}填退款帳戶：銀行「(\\d{3})」、帳號「(.+)」`), async ({ world }, who: string, bank: string, account: string) => {
  await fillAccount((await world.actor(who)).page, bank, account)
})

When(re(`${P}按「(確認取消|確認取消並退款|確認取消並重新預約|送出退款帳戶|重新申請退款)」`), async ({ world }, who: string, name: string) => {
  await visibleAction((await world.actor(who)).page, name).click()
})

// 從預約明細一路做完：按「取消預約」→ 填帳戶 → 按「確認取消並退款」→ 到退款結果頁
When(re(`${P}取消並退款，退款帳戶是${ACCOUNT}`), async ({ world }, who: string, bank: string, account: string) => {
  const a = await world.actor(who)
  const page = await world.use(who)
  const id = world.lastBooking(a.name)
  await open(page, `/my/bookings/${id}`)
  await visibleAction(page, '取消預約').click()
  await expect(page.getByRole('heading', { level: 1, name: '取消並退款' })).toBeVisible()
  await fillAccount(page, bank, account)
  await visibleAction(page, '確認取消並退款').click()
  await expect(page).toHaveURL(new RegExp(`/my/bookings/${id}/refund$`))
})

When(re(`${P}打開這筆預約的退款收據`), async ({ world }, who: string) => {
  const page = await world.use(who)
  await open(page, `/my/bookings/${world.lastBooking(who as PersonName)}/refund-receipt`)
})

// 收據頁的「回上一頁」（12/22，C1-1 的付款收據也用）
When(re(`${P}從預約明細點「(退款收據|查看與列印)」`), async ({ world }, who: string, link: string) => {
  const page = await world.use(who)
  const id = world.lastBooking(who as PersonName)
  await open(page, `/my/bookings/${id}`)
  await page.getByRole('main').getByRole('link', { name: link, exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/my/bookings/${id}/${link === '退款收據' ? 'refund-receipt' : 'receipt'}$`))
  // 網址先換、畫面後換：等收據的標題出來，才不會按到預約明細自己的「回上一頁」
  await expect(page.getByRole('heading', { level: 1, name: link === '退款收據' ? '退款收據' : '付款收據' })).toBeVisible()
})

When('在收據頁按「回上一頁」', async ({ world }) => {
  await world.page.getByRole('main').getByRole('link', { name: '回上一頁' }).click()
})

Then(re('回到這筆預約的明細'), async ({ world }) => {
  await expect(world.page).toHaveURL(new RegExp(`/my/bookings/${world.lastBooking(world.current!.name)}$`))
  await expect(world.page.getByRole('heading', { level: 1, name: '預約明細' })).toBeVisible()
})

// ─────────────── 繞過畫面直接呼叫 API ───────────────

When(re(`${P}繞過畫面取消這筆預約(?:，退款帳戶是${ACCOUNT})?(?:，退款金額改成 \\$(\\d+))?`), async ({ world }, who: string, bank?: string, account?: string, amount?: string) => {
  await world.api(who, 'POST', `/api/bookings/${world.lastBooking(who as PersonName)}/cancel`, {
    ...(bank && { bank_code: bank, account_no: account }),
    ...(amount && { amount: Number(amount) }),
  })
})

When(re(`${P}繞過畫面同時送出兩次取消，退款帳戶是${ACCOUNT}`), async ({ world }, who: string, bank: string, account: string) => {
  const url = `/api/bookings/${world.lastBooking(who as PersonName)}/cancel`
  const rs = await Promise.all([1, 2].map(() => world.api(who, 'POST', url, { bank_code: bank, account_no: account })))
  world.together = rs.map(r => ({ who: r.who, status: r.status, code: (r.body.data as { code?: string } | undefined)?.code }))
})

Then(re('只有一次取消成功，另一次的原因是「(.+)」'), async ({ world }, reason: string) => {
  expect(world.together.filter(r => r.status === 200)).toHaveLength(1)
  expect(world.together.find(r => r.status !== 200)?.code).toBe({ 現在的狀態不能這樣做: 'INVALID_STATE' }[reason])
})

// ─────────────── 畫面上看到的 ───────────────

// 退款結果頁的大標題：退款成功、退款確認中、退款沒有成功。確認中時頁面每 3 秒自己更新，最多等 1 分鐘
Then(re(`${P}(?:不用重新整理，就)?看到退款結果「(.+)」`), async ({ world }, who: string, title: string) => {
  const page = (await world.actor(who)).page
  await expect(page).toHaveURL(/\/refund$/)
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible({ timeout: 60_000 })
})

// 直接打開退款結果頁，同時記下頁面送出的 refund-check（確認中滿 30 分鐘後不該再送，12/17）
const refundChecks = new WeakMap<World, string[]>()
When(re(`${P}打開這筆預約的退款結果頁`), async ({ world }, who: string) => {
  const page = await world.use(who)
  const sent: string[] = []
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/refund-check')) sent.push(r.url()) })
  refundChecks.set(world, sent)
  await open(page, `/my/bookings/${world.lastBooking(who as PersonName)}/refund`)
})

Then('退款結果頁不會再向銀行查詢', async ({ world }) => {
  const sent = refundChecks.get(world)
  expect(sent, '要先打開退款結果頁').toBeTruthy()
  // 頁面每 3 秒問一次：等過兩輪還是 0 次才算
  await (await world.use(world.lastPayer!)).waitForTimeout(7_000)
  expect(sent).toHaveLength(0)
})

Then(re(`${P}在這筆預約的明細，沒有「(.+)」`), async ({ world }, who: string, name: string) => {
  const page = (await world.actor(who)).page
  await expect(page.getByRole('heading', { level: 1, name: '預約明細' })).toBeVisible()
  const main = page.getByRole('main')
  await expect(main.getByRole('link', { name, exact: true }).or(main.getByRole('button', { name, exact: true }))).toHaveCount(0)
})

// 審查報告 M6：只用鍵盤選銀行（焦點一直在銀行欄位上）
When(re(`${P}按方向鍵「下」，再按 Enter`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await page.locator('#bank').press('ArrowDown')
  await page.locator('#bank').press('Enter')
})

Then(re('銀行欄位是「(.+)」'), async ({ world }, text: string) => {
  await expect(world.page.locator('#bank')).toHaveValue(text)
})

Then(re('銀行的選項有「(.+)」'), async ({ world }, name: string) => {
  await expect(world.page.getByRole('listbox').getByRole('option').filter({ hasText: name })).not.toHaveCount(0)
})

Then(re('「(.+)」按鈕(不能按|可以按)'), async ({ world }, name: string, state: string) => {
  const b = world.page.getByRole('button', { name, exact: true }).filter({ visible: true })
  if (state === '不能按') await expect(b).toBeDisabled()
  else await expect(b).toBeEnabled()
})

Then(re('退款帳戶的銀行和帳號都是空的'), async ({ world }) => {
  await expect(world.page.locator('#bank')).toHaveValue('')
  await expect(world.page.locator('#account')).toHaveValue('')
})

Then(re('退款收據列出退款收據編號、原付款收據編號、顧客姓名「(.+)」、退款金額 \\$(\\d+)、退回「(.+)」'), async ({ world }, name: string, amount: string, account: string) => {
  const page = world.page
  const id = world.lastBooking(world.current!.name)
  const refund = check(await db.from('refunds').select('refund_receipt_no').eq('booking_id', id).eq('status', 'succeeded').single(), '查退款收據')
  const payment = check(await db.from('payments').select('receipt_no').eq('booking_id', id).not('receipt_no', 'is', null).single(), '查付款收據')
  const main = page.getByRole('main')
  await expect(main).toContainText(refund.refund_receipt_no!)
  await expect(main).toContainText(payment.receipt_no!)
  await expect(main).toContainText(name)
  await expect(main).toContainText(`$${amount}`)
  await expect(main).toContainText(account)
})

// ─────────────── 資料庫裡的結果 ───────────────

Then(re(`「(.+)」${D} ${H} 還被保留著`), async ({ world }, venue: string, date: string, hour: string) => {
  const rows = check(await db.from('booking_slots').select('booking_id').eq('venue_id', world.venueId(venue)).eq('date', realDate(date, world.anchor)).eq('hour', Number(hour)), '查時段')
  expect(rows).toHaveLength(1)
  expect(rows[0]!.booking_id).not.toBeNull()
})

Then(re(`${P}的退款金額是 \\$(\\d+)`), async ({ world }, who: string, amount: string) => {
  const rows = await refundsOf(world, who)
  expect(rows.length).toBeGreaterThan(0)
  expect(rows.at(-1)!.amount).toBe(Number(amount))
})

Then(re(`${P}的退款原因是「(.+)」`), async ({ world }, who: string, reason: string) => {
  expect((await refundsOf(world, who)).at(-1)!.reason).toBe(REASON[reason])
})

Then(re(`${P}有一張今天開的退款收據`), async ({ world }, who: string) => {
  const head = `F${todayTaipei().replaceAll('-', '')}-`
  const receipts = (await refundsOf(world, who)).map(f => f.refund_receipt_no).filter(Boolean)
  expect(receipts).toHaveLength(1)
  expect(receipts[0]!.startsWith(head)).toBe(true)
})

Then(re(`${P}沒有退款收據`), async ({ world }, who: string) => {
  expect((await refundsOf(world, who)).filter(f => f.refund_receipt_no)).toHaveLength(0)
})

Then(re(`${P}的退款由舊到新是：`), async ({ world }, who: string, table: DataTable) => {
  const expected = table.hashes().map(r => ({ status: REFUND_STATUS[r['狀態']!.trim()], failure_reason: FAILURE[r['原因']!.trim()] }))
  await expect.poll(async () => (await refundsOf(world, who)).map(f => ({ status: f.status, failure_reason: f.failure_reason }))).toEqual(expected)
})

// C3 規則 3（11/27 決定不加密）：完整帳號存在退款記錄裡，遮罩欄位裡沒有完整帳號
Then(re(`${P}的退款記錄存了完整帳號「([0-9]+)」`), async ({ world }, who: string, account: string) => {
  const refunds = await refundsOf(world, who)
  expect(refunds.length).toBeGreaterThan(0)
  for (const f of refunds) {
    expect(f.account_no).toBe(account)
    expect(f.account_masked).not.toContain(account)
  }
})

// B4：付／退款列表上，從某一筆點進明細一路取消（12/07 前在我的預約）
When(re(`${P}取消這筆待付款`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  const id = world.lastBooking(who as PersonName)
  await page.getByRole('main').locator(`a[href="/my/bookings/${id}"]`).click()
  await expect(page.getByRole('heading', { level: 1, name: '預約明細' })).toBeVisible()
  await visibleAction(page, '取消預約').click()
  await expect(page.getByRole('heading', { level: 1, name: '取消預約' })).toBeVisible()
  await visibleAction(page, '確認取消').click()
  await expect(page.getByRole('heading', { level: 1, name: '預約明細' })).toBeVisible()
  await expect(page.getByRole('main').getByText('已取消').first()).toBeVisible()
  // 回到付／退款，看列表
  await open(page, '/my/payments')
})

// ─────────────── C2 規則 7：一天裡自己取消待付款第 5 次，禁止預約 3 天（11/26 決定，11/27 寫步驟） ───────────────

/**
 * 直接在資料庫寫幾筆「顧客自己取消的待付款」，當作之前取消過的次數。
 * 不加進 world 的預約清單：「這筆預約」指的還是情境裡送出的那筆。清除時照帳號整批刪，這幾筆也會一起刪。
 * when：'today' 是剛剛（幾秒前），'yesterday' 是台灣時間今天 00:00 的前 1 小時
 */
async function pastCancels(world: World, who: string, n: number, when: 'today' | 'yesterday') {
  const base = when === 'today' ? Date.now() - 5_000 : Date.parse(`${todayTaipei()}T00:00:00+08:00`) - 3600e3
  const rows = Array.from({ length: n }, (_, i) => {
    const cancelled = new Date(base - (n - i) * 1000)
    const created = new Date(cancelled.getTime() - 60e3)
    return {
      user_id: world.userId(who), venue_id: world.venueId('A 羽球場'), date: realDate('11/20', world.anchor), start_hour: 9 + i, hours: 1,
      price_per_hour: 300, amount: 300, status: 'cancelled', cancelled_by: 'customer',
      created_at: created.toISOString(), expires_at: new Date(created.getTime() + 15 * 60e3).toISOString(), cancelled_at: cancelled.toISOString(),
    }
  })
  check(await db.from('bookings').insert(rows), '寫入之前的取消')
}

Given(re(`${P}今天已經自己取消了 ([0-9]) 筆待付款`), async ({ world }, who: string, n: string) => {
  await pastCancels(world, who, Number(n), 'today')
})

Given(re(`之後${P}今天又自己取消了 ([0-9]) 筆待付款`), async ({ world }, who: string, n: string) => {
  await pastCancels(world, who, Number(n), 'today')
})

Given(re(`${P}昨天自己取消了 ([0-9]) 筆待付款`), async ({ world }, who: string, n: string) => {
  await pastCancels(world, who, Number(n), 'yesterday')
})

Then(re(`${P}沒有看到禁止預約的提醒`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await expect(visibleAction(page, '確認取消')).toBeVisible() // 等取消頁出來再看
  await expect(page.getByText('這次取消後，會禁止預約')).toHaveCount(0)
})

async function banOf(world: World, who: string) {
  return check(await db.from('users').select('banned_until, ban_reason').eq('id', world.userId(who)).single(), '查禁約')
}

Then(re(`${P}被禁約到 3 天後的同一時間`), async ({ world }, who: string) => {
  const u = await banOf(world, who)
  expect(u.ban_reason).toBe('cancel_limit')
  expect(Math.abs(Date.parse(u.banned_until!) - (Date.now() + 3 * 86400e3))).toBeLessThan(5 * 60e3)
})

Then(re(`${P}還是被禁約到 ${D}`), async ({ world }, who: string, date: string) => {
  const u = await banOf(world, who)
  // 「被禁約到 ＿」那一步寫的是那天中午
  expect(Date.parse(u.banned_until!)).toBe(taipeiTime(realDate(date, world.anchor), 12).getTime())
})

// 取消成功後是站內換頁，沒有重新載入：提示要自己出現（12/23 專案檢查）
Then(re(`不用重新整理，${P}在頁面上方看到「(.+)」`), async ({ world }, who: string, text: string) => {
  const page = (await world.actor(who)).page
  await expect(page.getByText(text).filter({ visible: true })).toBeVisible()
})

Then(re(`${P}看到「目前不能預約」和「一天內取消太多次」，到期日是 3 天後`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  const until = new Date(Date.now() + 3 * 86400e3).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' })
  // 12/21 起提示在版面頂端（每一頁都有），不在頁面的 main 裡
  const notice = page.getByText('目前不能預約').filter({ visible: true })
  await expect(notice).toBeVisible()
  await expect(notice).toContainText(until)
  await expect(page.getByText('一天內取消太多次').filter({ visible: true })).toBeVisible()
})

// 「取消並重新預約」成功後回到選時段畫面，帶著原本的日期、時段、時數（審查報告 L8）
Then(re(`${P}回到「(.+)」${D} 的選時段畫面`), async ({ world }, who: string, venue: string, date: string) => {
  const page = (await world.actor(who)).page
  await expect(page).toHaveURL(new RegExp(`/venues/${world.venueId(venue)}/book[?]date=${realDate(date, world.anchor)}(&|$)`))
})
