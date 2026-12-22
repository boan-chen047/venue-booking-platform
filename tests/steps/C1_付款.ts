// C1 付款與付款收據（features/C1-1_付款與通知.feature、C1-2_期限與晚到的付款.feature）
import { expect, type Page, type Request } from '@playwright/test'
import { Given, Then, When, type World } from './fixtures'
import { P, payLatest, sendNotification, testDoubles } from './共用'
import { check, db, type PersonName } from './support/db'
import { ECPAY_ORIGIN, notification } from './support/ecpay'
import { waitHydrated } from './support/ui'
import { todayTaipei } from '../../shared/utils/slot'
import { taipeiMonth } from '../../shared/utils/unpaid'

const re = (s: string) => new RegExp(`^${s}$`)

function payer(world: World): PersonName {
  if (!world.lastPayer) throw new Error('還沒有人前往付款')
  return world.lastPayer
}

// Cucumber 只把最外層的 () 當成參數，所以兩種「但是」各寫一組，不包在同一個 () 裡
When(re('綠界送來付款成功的通知(，但檢查碼不對)?(?:，但金額是 \\$(\\d+))?'), async ({ world }, badChecksum?: string, amount?: number) => {
  await payLatest(world, payer(world), {
    badChecksum: !!badChecksum,
    // 沒寫金額時這一組是 null（不是 undefined），用 != 兩種都擋
    ...(amount != null && { amount: Number(amount) }),
  })
})

When('綠界送來付款失敗的通知', async ({ world }) => {
  await payLatest(world, payer(world), { paid: false })
})

When('綠界又送來同一則通知', async ({ world }) => {
  if (!world.lastNotification) throw new Error('綠界還沒送過通知')
  await sendNotification(world, world.lastNotification)
})

Then('兩次送去綠界的訂單編號不一樣', async ({ world }) => {
  const [a, b] = (await world.actor(payer(world))).checkouts.slice(-2)
  expect(a?.MerchantTradeNo).toBeTruthy()
  expect(b?.MerchantTradeNo).toBeTruthy()
  expect(a!.MerchantTradeNo).not.toBe(b!.MerchantTradeNo)
})

Then(re('我們回覆綠界「(.+)」'), async ({ world }, reply: string) => {
  expect(world.ecpayReplies.at(-1)).toBe(reply)
})

const INVALID_REASON: Record<string, string> = { 檢查碼不對: 'bad_checksum', 金額不符: 'amount_mismatch' }

Then(re('這則通知有記錄下來，標記為「(.+)」'), async ({ world }, reason: string) => {
  const tradeNo = world.lastNotification!.MerchantTradeNo!
  const rows = check(await db.from('payment_notifications').select('is_valid, invalid_reason, payload').eq('merchant_trade_no', tradeNo), '查通知')
  expect(rows).toHaveLength(1)
  expect(rows[0]!.is_valid).toBe(false)
  expect(rows[0]!.invalid_reason).toBe(INVALID_REASON[reason])
  // 原樣記錄：送來什麼就存什麼
  expect(rows[0]!.payload).toEqual(world.lastNotification)
})

// 審查報告 H3：有人亂打通知網址。用這個人最近一筆訂單的編號（清測試資料時才刪得到），檢查碼故意算錯，
// 再塞一個很長的欄位把整則通知撐到指定大小
When(re('有人送來一則檢查碼不對、大小 (\\d+) KB 的假通知'), async ({ world }, kb: string) => {
  const checkout = (await world.actor(payer(world))).checkouts.at(-1)
  if (!checkout) throw new Error('還沒有人前往付款')
  const params = notification({ tradeNo: checkout.MerchantTradeNo!, amount: Number(checkout.TotalAmount), badChecksum: true })
  await sendNotification(world, { ...params, Padding: 'x'.repeat(Number(kb) * 1024) })
})

async function fakeNotices(world: World) {
  const tradeNo = world.lastNotification!.MerchantTradeNo!
  return check(await db.from('payment_notifications').select('is_valid, invalid_reason, payload').eq('merchant_trade_no', tradeNo), '查通知')
}

Then('這則假通知有記錄下來，只存了前 2 KB', async ({ world }) => {
  const rows = await fakeNotices(world)
  expect(rows).toHaveLength(1)
  expect(rows[0]!.invalid_reason).toBe('bad_checksum')
  const payload = rows[0]!.payload as { truncated?: boolean, raw_prefix?: string }
  expect(payload.truncated).toBe(true)
  expect(Buffer.byteLength(payload.raw_prefix ?? '')).toBeLessThanOrEqual(2048)
})

Then('這則假通知沒有記錄下來', async ({ world }) => {
  expect(await fakeNotices(world)).toHaveLength(0)
})

/** 這筆預約的付款收據（付款成功的那幾筆付款） */
async function receipts(world: World, who: string) {
  return check(await db.from('payments').select('receipt_no, receipt_customer_name, status')
    .eq('booking_id', world.lastBooking(who as PersonName)).not('receipt_no', 'is', null), '查收據')
}

Then(re(`${P}有一張今天開的付款收據，收據上的姓名是「(.+)」`), async ({ world }, who: string, name: string) => {
  const rs = await receipts(world, who)
  expect(rs).toHaveLength(1)
  // 收據編號：R＋今天日期＋當天第幾張（migration 006 的 next_receipt_no）
  expect(rs[0]!.receipt_no).toMatch(new RegExp(`^R${todayTaipei().replaceAll('-', '')}-\\d{4}$`))
  expect(rs[0]!.receipt_customer_name).toBe(name)
})

Then(re(`${P}的預約只有一張付款收據`), async ({ world }, who: string) => {
  expect(await receipts(world, who)).toHaveLength(1)
})

function watchBookingRequests(page: Page, detailUrl: URL) {
  const pending = new Set<Request>()
  const counts = { started: 0, finished: 0, failed: 0, stop }

  function onRequest(request: Request) {
    const url = new URL(request.url())
    if (request.method() !== 'GET' || url.origin !== detailUrl.origin || url.pathname !== detailUrl.pathname) return
    pending.add(request)
    counts.started++
  }

  function onFinished(request: Request) {
    if (pending.delete(request)) counts.finished++
  }

  function onFailed(request: Request) {
    if (pending.delete(request)) counts.failed++
  }

  function stop() {
    page.off('request', onRequest)
    page.off('requestfinished', onFinished)
    page.off('requestfailed', onFailed)
  }

  page.on('request', onRequest)
  page.on('requestfinished', onFinished)
  page.on('requestfailed', onFailed)
  return counts
}

// 綠界用「瀏覽器送出表單」把顧客導回我們的 OrderResultURL。從綠界（替身）的網域送出，跟真的一樣是跨網站的 POST
async function returnFromEcpay(world: World, who: string) {
  const a = await world.actor(who)
  world.current = a
  const checkout = a.checkouts.at(-1)
  if (!checkout) throw new Error(`${who}還沒有前往付款`)
  const bookingId = world.lastBooking(a.name)
  const params = notification({ tradeNo: checkout.MerchantTradeNo!, amount: Number(checkout.TotalAmount) })
  await a.page.goto(`${ECPAY_ORIGIN}/Cashier/AioCheckOut/V5`)
  world.paymentResultRequests?.stop()
  world.paymentResultRequests = watchBookingRequests(a.page, new URL(`/api/bookings/${bookingId}`, world.baseURL))
  await a.page.evaluate(({ action, params }) => {
    const form = document.createElement('form')
    form.method = 'POST'
    form.action = action
    for (const [k, v] of Object.entries(params)) {
      const input = document.createElement('input')
      input.type = 'hidden'
      input.name = k
      input.value = v
      form.appendChild(input)
    }
    document.body.appendChild(form)
    form.submit()
  }, { action: `${world.baseURL}/api/webhooks/ecpay/return`, params })
  await expect(a.page).toHaveURL(new RegExp(`/my/bookings/${bookingId}/result$`))
  world.paymentResultTimeOrigin = await a.page.evaluate(() => performance.timeOrigin)
}

When(re(`${P}付完款被綠界導回(?:，綠界的通知還沒到)?`), async ({ world }, who: string) => {
  await returnFromEcpay(world, who)
})

Given(re(`${P}在綠界付完款後被導回網站，綠界的通知沒送到`), async ({ world }, who: string) => {
  const a = await world.actor(who)
  const tradeNo = a.checkouts.at(-1)?.MerchantTradeNo
  if (!tradeNo) throw new Error(`${who}還沒有前往付款`)
  const bookingId = world.lastBooking(a.name)
  const payment = async () => check(await db.from('payments').select('status, returned_at, query_count, receipt_no')
    .eq('merchant_trade_no', tradeNo).eq('booking_id', bookingId).single(), '查付款')
  expect((await payment()).returned_at).toBeNull()

  await testDoubles(world, { ecpay_query: { trade_no: tradeNo, result: 'no_response' } })
  await returnFromEcpay(world, who)

  const [returned, booking, user] = await Promise.all([
    payment(),
    db.from('bookings').select('status').eq('id', bookingId).single().then(r => check(r, '查預約')),
    db.from('users').select('unpaid_count').eq('id', world.userId(who)).single().then(r => check(r, '查未付款次數')),
  ])
  expect(returned.returned_at).toBeTruthy()
  expect(returned).toMatchObject({ status: 'pending', query_count: 0, receipt_no: null })
  expect(booking.status).toBe('expired')
  expect(user.unpaid_count).toBe(1)
  // 補送通知前，結果頁已經顯示正在確認，才能驗證接下來是同頁更新。
  await expect(a.page.getByRole('heading', { name: '付款結果確認中', exact: true })).toBeVisible()
})

Then(re(`${P}不用重新整理，就看到「預約完成」和收據編號`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  const url = page.url()
  // 付款結果頁每 2 秒問一次後端，最多 30 秒
  await expect(page.getByRole('heading', { name: '預約完成' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(/^R\d{8}-\d{4}$/)).toBeVisible()
  expect(page.url()).toBe(url)
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(world.paymentResultTimeOrigin)
})

// 付款結果頁最多等 30 秒（每 2 秒問一次後端），之後改顯示「付款還在確認」。要真的等，所以 timeout 放寬到 45 秒
Then(re(`30 秒後${P}看到「(.+)」`), async ({ world }, who: string, text: string) => {
  const page = (await world.actor(who)).page
  await expect(page.getByText(text).filter({ visible: true }).first()).toBeVisible({ timeout: 45_000 })
})

// 初次資料由伺服器渲染，瀏覽器在 30 秒內每 2 秒更新一次。
const RESULT_POLL_COUNT = 15

Then(re(`30 秒後付款結果頁停止自動更新，${P}仍看到「([^」]+)」`), async ({ world }, who: string, text: string) => {
  const a = await world.actor(who)
  await expect(a.page.getByText('畫面會自動更新，最多等 30 秒。', { exact: true })).toBeHidden({ timeout: 45_000 })
  // 提示消失時最後一次請求才送出，等它收完回應才補送通知。
  await expect.poll(() => world.paymentResultRequests).toMatchObject({ started: RESULT_POLL_COUNT, finished: RESULT_POLL_COUNT, failed: 0 })
  await expect(a.page.getByRole('heading', { name: text, exact: true })).toBeVisible()
})

When(re(`${P}在付款結果頁點「預約明細」，不重新載入整頁`), async ({ world }, who: string) => {
  const a = await world.actor(who)
  const path = `/my/bookings/${world.lastBooking(a.name)}`
  await expect(a.page).toHaveURL(new RegExp(`${path}/result$`))
  await waitHydrated(a.page)
  // 通知已補到，舊結果頁仍在確認，下一頁必須自己取得最新狀態。
  await expect(a.page.getByRole('heading', { name: '付款結果確認中', exact: true })).toBeVisible()
  expect(world.paymentResultRequests).toMatchObject({ started: RESULT_POLL_COUNT, finished: RESULT_POLL_COUNT, failed: 0 })
  await a.page.getByRole('main').getByRole('link', { name: '預約明細', exact: true }).click()
  await expect(a.page).toHaveURL(new RegExp(`${path}$`))
  await expect(a.page.getByRole('heading', { level: 1, name: '預約明細', exact: true })).toBeVisible()
  expect(await a.page.evaluate(() => performance.timeOrigin)).toBe(world.paymentResultTimeOrigin)
  await expect.poll(() => world.paymentResultRequests).toMatchObject({ started: RESULT_POLL_COUNT + 1, finished: RESULT_POLL_COUNT + 1, failed: 0 })
})

Then(re('付款收據列出收據編號、顧客姓名「(.+)」、付款方式「(.+)」和付款時間'), async ({ world }, name: string, method: string) => {
  const panel = world.page.locator('section').filter({ has: world.page.getByRole('heading', { name: '付款收據' }) })
  const value = (label: string) => panel.locator('dt', { hasText: label }).locator('xpath=following-sibling::dd[1]')
  await expect(value('收據編號')).toHaveText(/^R\d{8}-\d{4}$/)
  await expect(value('顧客姓名')).toHaveText(name)
  await expect(value('付款方式')).toHaveText(method)
  await expect(value('付款時間')).toHaveText(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/)
})

// ─────────────── 未付款次數與禁約（11/13 的決定，功能清單第 13、15 題） ───────────────

// 015 起次數記在 unpaid_month 那個月，所以月份也要設成這個月
Given(re(`${P}這個月已經有 ([0-9]) 次未付款`), async ({ world }, who: string, n: string) => {
  check(await db.from('users').update({ unpaid_count: Number(n), unpaid_month: taipeiMonth() }).eq('id', world.userId(who)), '設定未付款次數')
})

// 不等正式排程（它會跳過測試帳號）：照送出的先後，一筆一筆呼叫排程會用的資料庫函式。
// 不呼叫 expire_bookings()：它會把資料庫裡所有逾時的預約都處理掉，包含不是測試建的。
When(re(`排程把${P}逾時的預約都改成「已失效」`), async ({ world }, who: string) => {
  for (const id of (await world.actor(who)).bookingIds) {
    check(await db.rpc('expire_booking', { p_booking_id: id }), '釋放逾時預約')
  }
})

Then(re(`${P}(被禁約了|沒有被禁約)`), async ({ world }, who: string, banned: string) => {
  const u = check(await db.from('users').select('banned_until').eq('id', world.userId(who)).single(), '查帳號')
  const isBanned = !!u.banned_until && Date.parse(u.banned_until) > Date.now()
  expect(isBanned).toBe(banned === '被禁約了')
  world.bannedUntil = u.banned_until ?? undefined
})

/** 最近一次送去綠界的那筆訂單，是哪一筆預約的 */
async function payingBooking(world: World): Promise<number> {
  const tradeNo = (await world.actor(payer(world))).checkouts.at(-1)?.MerchantTradeNo
  if (!tradeNo) throw new Error('還沒有人前往付款')
  return check(await db.from('payments').select('booking_id').eq('merchant_trade_no', tradeNo).single(), '查付款').booking_id
}

// 場次已經過去的預約沒辦法用送出預約的方式建，所以把剛才那筆的場次日期改成昨天
Given('綠界的通知拖到場次開始後才送到', async ({ world }) => {
  const yesterday = new Date(Date.parse(`${todayTaipei()}T00:00:00Z`) - 24 * 3600e3).toISOString().slice(0, 10)
  check(await db.from('bookings').update({ date: yesterday }).eq('id', await payingBooking(world)), '把場次改成昨天')
})

// 把逾時的時間往前調 35 天（一定是上個月以前），再把次數設成「每月 1 日歸零之後、這個月新累計的」
Given(re(`這筆預約是上個月逾時的，${P}這個月的未付款次數是 ([0-9])`), async ({ world }, who: string, n: string) => {
  const id = await payingBooking(world)
  const b = check(await db.from('bookings').select('created_at, expires_at').eq('id', id).single(), '查預約時間')
  const back = 35 * 24 * 3600e3
  check(await db.from('bookings').update({
    created_at: new Date(Date.parse(b.created_at) - back).toISOString(),
    expires_at: new Date(Date.parse(b.expires_at) - back).toISOString(),
  }).eq('id', id), '把逾時時間改成上個月')
  check(await db.from('users').update({ unpaid_count: Number(n), unpaid_month: taipeiMonth() }).eq('id', world.userId(who)), '設定未付款次數')
})
