// 排程（features/E1_逾時釋放與禁約.feature，和 C1-1、C1-2、C4 裡排程的情境）
//
// 「排程執行」不等真的排程，直接做排程會做的事：
//   * 每分鐘的逾時釋放：對這個情境建立的預約一筆一筆呼叫 expire_booking（資料庫排程呼叫的 expire_bookings 會處理全部的預約，
//     包含不是測試建的，所以不直接呼叫它）
//   * 查詢付款、退款：呼叫排程 API /api/cron/query-payments、/api/cron/confirm-refunds，只處理這個情境的預約（開發模式才能指定）
//   * 每月 1 日：呼叫 reset_unpaid_counts()
// 綠界、銀行查詢的結果用開發模式的測試替身指定（server/utils/testDoubles.ts）。
import { createHash } from 'node:crypto'
import { expect } from '@playwright/test'
import { Given, Then, When, type World } from './fixtures'
import { D, H, P, ensureMember, payLatest, startPayment, submitBooking, testDoubles } from './共用'
import { check, db, type PersonName } from './support/db'
import { CLOCK_MARGIN_MS, oneMonthLaterTaipei } from './support/dates'
import { open, waitHydrated } from './support/ui'
import type { PaymentJobResult } from '../../server/utils/scheduled'
import type { AdminPayments } from '../../shared/types/admin'
import { todayTaipei } from '../../shared/utils/slot'

const re = (s: string) => new RegExp(`^${s}$`)

/** 這個情境所有人送出的預約 */
function allBookings(world: World): number[] {
  return [...world.actors.values()].flatMap(a => a.bookingIds)
}

/** 呼叫排程 API（查退款或查付款），只處理這個情境的預約。有任何一筆出錯就當成失敗 */
async function cron<Result extends { errors: number }>(world: World, job: 'confirm-refunds' | 'query-payments'): Promise<Result> {
  const a = await world.actor('王經理')
  const r = await a.context.request.post(`/api/cron/${job}`, { data: { booking_ids: allBookings(world) }, failOnStatusCode: false })
  const text = await r.text()
  expect(r.status(), text).toBe(200)
  const result = JSON.parse(text) as Result
  expect(result.errors, text).toBe(0)
  return result
}

/** 最近一次送去綠界的那筆付款 */
async function latestPayment(world: World) {
  const tradeNo = world.lastPayer && (await world.actor(world.lastPayer)).checkouts.at(-1)?.MerchantTradeNo
  if (!tradeNo) throw new Error('還沒有人前往付款')
  return check(await db.from('payments').select('id, merchant_trade_no, booking_id, created_at, returned_at, query_count').eq('merchant_trade_no', tradeNo).single(), '查付款')
}

/** 這筆預約最新的一筆退款 */
export async function latestRefund(world: World, who: string) {
  const rows = check(await db.from('refunds').select('id, status, confirming_since, created_at')
    .eq('booking_id', world.lastBooking(who as PersonName)).order('id', { ascending: false }).limit(1), '查退款')
  if (!rows[0]) throw new Error(`${who}這筆預約沒有退款`)
  return rows[0]
}

// ─────────────── 逾時釋放（每分鐘，資料庫排程） ───────────────

async function expireAll(world: World) {
  for (const id of allBookings(world)) check(await db.rpc('expire_booking', { p_booking_id: id }), '釋放逾時預約')
}

When(re('每分鐘的排程(?:又)?執行(?:一次)?'), async ({ world }) => {
  await expireAll(world)
})

// 「過了 6 分鐘」：把這個情境還在待付款的預約往前調 6 分鐘
When(re('過了 ([0-9]+) 分鐘，每分鐘的排程又執行一次'), async ({ world }, min: string) => {
  const ms = Number(min) * 60e3 + CLOCK_MARGIN_MS
  for (const id of allBookings(world)) {
    const b = check(await db.from('bookings').select('status, created_at, expires_at').eq('id', id).single(), '查預約')
    if (b.status !== 'pending') continue
    check(await db.from('bookings').update({
      created_at: new Date(Date.parse(b.created_at) - ms).toISOString(),
      expires_at: new Date(Date.parse(b.expires_at) - ms).toISOString(),
    }).eq('id', id), '調整預約時間')
  }
  await expireAll(world)
})

Then(re(`${P}被禁約到一個月後的同一天、同一時間`), async ({ world }, who: string) => {
  const u = check(await db.from('users').select('banned_until').eq('id', world.userId(who)).single(), '查帳號')
  expect(u.banned_until).toBeTruthy()
  const until = new Date(u.banned_until!)
  // 台灣時間的一個月後（migration 019）；資料庫用的是交易開始的時間，跟這裡差幾秒
  const expected = oneMonthLaterTaipei(new Date())
  expect(Math.abs(until.getTime() - expected.getTime())).toBeLessThan(2 * 60e3)
})

Then(re(`${P}的禁約到期日沒有改變`), async ({ world }, who: string) => {
  if (!world.bannedUntil) throw new Error('前面還沒確認過被禁約')
  const u = check(await db.from('users').select('banned_until').eq('id', world.userId(who)).single(), '查帳號')
  expect(Date.parse(u.banned_until!)).toBe(Date.parse(world.bannedUntil))
})

// ─────────────── 每月 1 日歸零（資料庫排程） ───────────────

// reset_unpaid_counts() 會把所有人的次數歸零。正式資料庫裡的帳號是長久資料，所以先確認測試帳號以外沒有人的次數不是 0，
// 這樣呼叫它只會動到測試帳號
When('每月 1 日的排程執行', async ({ world }) => {
  const others = check(await db.from('users').select('id').not('line_user_id', 'like', 'test-%').neq('unpaid_count', 0), '查其他帳號')
  if (others.length) throw new Error(`有 ${others.length} 個不是測試的帳號未付款次數不是 0，不能在正式資料庫呼叫 reset_unpaid_counts()`)
  // 015 起只歸零「不是這個月」的次數。測試沒辦法真的等到下個月 1 日，所以把測試帳號的次數改成上個月的，當作月份換了
  const [y, m] = todayTaipei().split('-').map(Number)
  const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
  check(await db.from('users').update({ unpaid_month: lastMonth }).like('line_user_id', 'test-%').neq('unpaid_count', 0), '當作月份換了')
  check(await db.rpc('reset_unpaid_counts'), '每月 1 日歸零')
  // 每月 1 日也產生上個月的月報表、刪掉超過 5 年的備份檔（E4，12/10）。開發模式寫到假 Drive，不會真的上傳
  const r = await fetch(`${world.baseURL}/api/cron/backup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ which: 'monthly' }) })
  expect(r.status, await r.text()).toBe(200)
})

// ─────────────── 查詢付款（每 5 分鐘的排程 API /api/cron/query-payments） ───────────────

/**
 * 「付款建立後已經過了 N 分鐘」：付款的建立時間（和導回時間）往前調 N 分鐘，
 * 查詢次數設成「N 分鐘以前就該查的次數」：那幾次已經查過、都還沒付款，現在輪到第 N 分鐘這一次。
 *   付款確認中（有導回）：第 10、20、40 分鐘查；預約已失效（沒導回）：第 20、40 分鐘查（02 圖 13）
 */
Given(re('付款建立後已經過了 ([0-9]+) 分鐘'), async ({ world }, min: string) => {
  const p = await latestPayment(world)
  const n = Number(min)
  const ms = n * 60e3 + CLOCK_MARGIN_MS
  const points = p.returned_at ? [10, 20, 40] : [20, 40]
  check(await db.from('payments').update({
    created_at: new Date(Date.parse(p.created_at) - ms).toISOString(),
    ...(p.returned_at && { returned_at: new Date(Date.parse(p.returned_at) - ms).toISOString() }),
    query_count: points.filter(m => m < n).length,
  }).eq('id', p.id), '調整付款時間')
})

Given(re('付款建立已經滿 ([0-9]+) 分鐘'), async ({ world }, min: string) => {
  const p = await latestPayment(world)
  const createdAt = new Date(Date.now() - Number(min) * 60e3 - CLOCK_MARGIN_MS).toISOString()
  check(await db.from('payments').update({ created_at: createdAt }).eq('id', p.id), '調整付款建立時間')
})

// 付款確認中已經 N 分鐘（E1-Q4）：送出預約、前往付款、被導回，再把導回時間往前調
Given(re(`${P}的預約「(.+)」${D} ${H} 共 ([0-9]) 小時已經「付款確認中」([0-9]+) 分鐘`), async ({ world }, who: string, venue: string, date: string, hour: string, hours: string, min: string) => {
  await ensureMember(world, who)
  const r = await submitBooking(world, who, venue, date, hour, hours)
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  const fields = await startPayment(world, who)
  check(await db.rpc('mark_payment_returned', { p_trade_no: fields.MerchantTradeNo! }), '導回')
  const p = await latestPayment(world)
  const n = Number(min)
  check(await db.from('payments').update({
    created_at: new Date(Date.parse(p.created_at) - n * 60e3 - CLOCK_MARGIN_MS).toISOString(),
    returned_at: new Date(Date.parse(p.returned_at!) - n * 60e3 - CLOCK_MARGIN_MS).toISOString(),
    query_count: [10, 20, 40].filter(m => m < n).length,
  }).eq('id', p.id), '調整付款時間')
})

const ECPAY_RESULT: Record<string, 'paid' | 'unpaid'> = { 已付款: 'paid', 還沒付款: 'unpaid', 沒有付款: 'unpaid' }

Given(re('(?:綠界恢復正常，)?(?:綠界)?查詢的結果是(已付款|還沒付款|沒有付款)'), async ({ world }, result: string) => {
  await testDoubles(world, { ecpay_query: { trade_no: (await latestPayment(world)).merchant_trade_no, result: ECPAY_RESULT[result] } })
})

Given('向綠界查詢時綠界沒有回應', async ({ world }) => {
  await testDoubles(world, { ecpay_query: { trade_no: (await latestPayment(world)).merchant_trade_no, result: 'no_response' } })
})

When(re('查詢付款的排程(?:又)?執行(?:一次)?'), async ({ world }) => {
  world.lastPaymentQuery = await cron<PaymentJobResult>(world, 'query-payments')
})

Then(re('這筆付款的查詢次數(還是|是) ([0-9]+)'), async ({ world }, verb: string, n: string) => {
  if (verb === '還是' && n === '0') {
    expect(world.lastPaymentQuery).toMatchObject({ checked: 1, noResponse: 1 })
  }
  expect((await latestPayment(world)).query_count).toBe(Number(n))
})

// 只是說明情境（瀏覽器沒被導回、通知也沒送）：什麼都不用做
Given(re(`${P}在綠界付完款就關掉網頁，綠界的通知也沒送到`), async ({ world: _ }, _who: string) => {})

// 查滿了：就算綠界現在說已付款，再跑一次排程也不會去查，預約照樣是已失效、次數不變
Then('這筆付款之後不會再向綠界查詢', async ({ world }) => {
  const before = await latestPayment(world)
  await testDoubles(world, { ecpay_query: { trade_no: before.merchant_trade_no, result: 'paid' } })
  const result = await cron<PaymentJobResult>(world, 'query-payments')
  expect(result.checked).toBe(0)
  const after = await latestPayment(world)
  expect(after.query_count).toBe(before.query_count)
  const b = check(await db.from('bookings').select('status').eq('id', before.booking_id).single(), '查預約')
  expect(b.status).toBe('expired')
  if (before.returned_at) {
    const { page } = await world.actor(world.lastPayer!)
    await open(page, `/my/bookings/${before.booking_id}/result`)
    await expect(page.getByRole('heading', { name: '這筆預約已經結束', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: '付款結果確認中', exact: true })).toBeHidden()
  }
})

const LATE_PAYMENT_FILTER = { 確認中: 'late_checking', 未查到付款: 'late_unconfirmed' } as const
type LatePaymentLabel = keyof typeof LATE_PAYMENT_FILTER

Then(re('這筆付款顯示「(確認中|未查到付款)」，沒有標成紅色'), async ({ world }, label: LatePaymentLabel) => {
  const p = await latestPayment(world)
  const page = world.page
  // 調整建立時間可能跨到上個月，後台要看該筆付款所在的月份（還沒入帳的照建立時間分，12/16 起年、月分開選）。
  const [year, month] = todayTaipei(new Date(p.created_at)).split('-') as [string, string]
  await waitHydrated(page)
  const yearFilter = page.getByRole('combobox', { name: '年' })
  if (await yearFilter.inputValue() !== year) await yearFilter.selectOption(year)
  const monthFilter = page.getByRole('combobox', { name: '月' })
  if (await monthFilter.inputValue() !== month) await monthFilter.selectOption(month)

  const order = page.getByRole('cell', { name: p.merchant_trade_no, exact: true })
  const row = page.getByRole('row').filter({ has: order })
  await expect(row).toHaveCount(1)
  // 「狀態」那一欄照表頭找第幾欄：12/16 D2 把「綠界訂單」移到最後一欄，原本看最後一欄就找不到狀態（12/17 夜間測試 4 個失敗）
  const headers = await page.getByRole('table').locator('thead th').allInnerTexts()
  const col = headers.findIndex(h => h.trim() === '狀態')
  expect(col, '付款記錄要有「狀態」欄').toBeGreaterThanOrEqual(0)
  const state = row.getByRole('cell').nth(col).getByText(label, { exact: true })
  await expect(state).toBeVisible()
  await expect(state).toHaveClass(/\bbg-hold-bg\b/)
  await expect(row).not.toHaveClass(/\balert\b/)

  const statusFilter = page.getByRole('combobox', { name: '狀態' })
  async function selectStatus(name: LatePaymentLabel, shouldShow: boolean) {
    const [response] = await Promise.all([
      page.waitForResponse((r) => {
        const url = new URL(r.url())
        return r.request().method() === 'GET' && url.pathname === '/api/admin/payments'
          && url.searchParams.get('status') === LATE_PAYMENT_FILTER[name]
      }, { timeout: 10_000 }),
      statusFilter.selectOption({ label: name }),
    ])
    expect(response.ok()).toBe(true)
    const { items } = await response.json() as AdminPayments
    expect(items.some(item => item.merchant_trade_no === p.merchant_trade_no)).toBe(shouldShow)
    await expect(row).toHaveCount(shouldShow ? 1 : 0)
  }

  // 忽略篩選時，正確狀態底下仍找得到訂單，所以也驗它會被另一個狀態排除。
  await selectStatus(label === '確認中' ? '未查到付款' : '確認中', false)
  await selectStatus(label, true)
  await expect(state).toBeVisible()
})

Then(re(`${P}這筆付款標成紅色，註明「(.+)」`), async ({ world }, who: string, label: string) => {
  const tradeNo = (await latestPayment(world)).merchant_trade_no
  const row = world.page.getByRole('row').filter({ hasText: tradeNo })
  await expect(row).toHaveCount(1)
  await expect(row).toHaveClass(/alert/)
  await expect(row).toContainText(label)
  void who
})

// ─────────────── 查詢退款（每分鐘的排程 API /api/cron/confirm-refunds） ───────────────

/**
 * 取消已付款的預約，退款逾時（確認中或處理中）已經 N 分鐘。
 * 退款帳戶用模擬銀行的 998（逾時、查到沒轉出去、同一個帳戶再轉一次就成功），之後的步驟再決定銀行查到什麼。
 * 「處理中、一直沒有寫入結果」：後端在轉帳途中中斷，所以把確認中改回處理中、沒有確認中的時間
 */
Given(re(`${P}取消已付款的預約「(.+)」${D} ${H}，退款「(確認中|處理中)」已經 ([0-9]+) 分鐘(?:，一直沒有寫入結果)?`), async ({ world }, who: string, venue: string, date: string, hour: string, state: string, min: string) => {
  await stuckRefund(world, who, venue, date, hour, state as '確認中' | '處理中', Number(min))
})

/** 取消已付款的預約，退款停在確認中或處理中已經 N 分鐘（D3「有一筆退款確認中已經 31 分鐘」也用） */
export async function stuckRefund(world: World, who: string, venue: string, date: string, hour: string, state: '確認中' | '處理中', min: number) {
  await ensureMember(world, who)
  expect((await submitBooking(world, who, venue, date, hour, '1')).status).toBe(201)
  await startPayment(world, who)
  await payLatest(world, who)
  const r = await world.api(who, 'POST', `/api/bookings/${world.lastBooking(who as PersonName)}/cancel`, { bank_code: '012', account_no: '123456789998' })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  expect(r.body.refund).toBe('confirming')

  const f = await latestRefund(world, who)
  const back = (iso: string) => new Date(Date.parse(iso) - min * 60e3 - CLOCK_MARGIN_MS).toISOString()
  check(await db.from('refunds').update(state === '確認中'
    ? { created_at: back(f.created_at), confirming_since: back(f.confirming_since!) }
    : { created_at: back(f.created_at), status: 'processing', confirming_since: null },
  ).eq('id', f.id), '調整退款時間')
}

// 模擬銀行裡這筆轉帳改成「已轉出」（逾時，其實錢已經轉過去了）
Given('銀行現在查得到這筆已經轉出', async ({ world }) => {
  const f = await latestRefund(world, world.lastPayer!)
  // 前面設了「銀行一直沒有回覆」的話，現在銀行有回覆了
  await testDoubles(world, { bank_no_answer: { ref: String(f.id), on: false } })
  check(await db.from('mock_bank_transfers').update({ transferred: true, status: 'transferred' }).eq('ref', String(f.id)), '改模擬銀行')
})

// 998 本來就是這樣：查到沒轉出去，同一個帳戶再轉一次就成功。確認一下模擬銀行裡是這個帳號、沒轉出
Given('銀行現在查得到這筆沒有轉出去，再轉一次會成功', async ({ world }) => {
  const f = await latestRefund(world, world.lastPayer!)
  await testDoubles(world, { bank_no_answer: { ref: String(f.id), on: false } })
  const t = check(await db.from('mock_bank_transfers').select('transferred, account_hash').eq('ref', String(f.id)).single(), '查模擬銀行')
  expect(t.transferred).toBe(false)
  expect(t.account_hash).toBe(createHash('sha256').update('123456789998').digest('hex'))
})

Given('銀行一直沒有回覆', async ({ world }) => {
  await bankNoAnswer(world)
})

/** 銀行查這筆退款一直沒有回覆（開發模式的測試替身） */
export async function bankNoAnswer(world: World) {
  const f = await latestRefund(world, world.lastPayer!)
  await testDoubles(world, { bank_no_answer: { ref: String(f.id), on: true } })
}

When('每分鐘的退款查詢排程執行', async ({ world }) => {
  await cron(world, 'confirm-refunds')
})

const REFUND_STATUS: Record<string, string> = { 處理中: 'processing', 確認中: 'confirming', 退款成功: 'succeeded', 退款失敗: 'failed' }

Then(re(`${P}的退款狀態(?:還)?是「(.+)」`), async ({ world }, who: string, status: string) => {
  expect((await latestRefund(world, who)).status).toBe(REFUND_STATUS[status])
})

// 跟排程用同一個規則（server/utils/refunds.ts 的 shouldConfirm）：確認中滿 5 秒、還沒滿 30 分鐘才查
Then(re('下一分鐘的排程(還會再|不會再)查這筆退款'), async ({ world }, will: string) => {
  const f = await latestRefund(world, world.lastPayer!)
  expect(f.status).toBe('confirming')
  const since = Date.parse(f.confirming_since!)
  const next = Date.now() + 60e3
  const due = next - since >= 5e3 && next - since < 30 * 60e3
  expect(due).toBe(will === '還會再')
})

Then(re(`${P}在後台的「退款記錄」看到這筆標成紅色`), async ({ world }, who: string) => {
  await ensureMember(world, who)
  const page = await world.use(who)
  await open(page, '/admin/refunds')
  const row = page.locator('tr.alert')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('確認中超過 30 分鐘')
})
