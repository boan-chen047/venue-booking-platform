// D2 預約總覽、付款記錄、報表（features/D2_預約總覽付款記錄報表.feature）
// 共用的句子在別的檔：打開後台的「＿」、打開後台 ＿ 的預約總覽、付款記錄有一筆（P1）；把「狀態」篩選成（B3）；
// 這筆付款標成紅色（E1）；打開報表選這個月、沒有修改的按鈕（E3）。
import { expect, type Locator } from '@playwright/test'
import type { DataTable } from 'playwright-bdd'
import { Given, Then, When, type World } from './fixtures'
import { D, H, P, ensureMember, payLatest, startPayment, submitBooking } from './共用'
import { displayName, isPerson, type PersonName } from './support/db'
import { realDate } from './support/dates'
import { hourText, open, waitHydrated } from './support/ui'
import { maskName } from '../../shared/utils/mask'
import { todayTaipei } from '../../shared/utils/slot'

const re = (s: string) => new RegExp(`^${s}$`)

/** 列表上的顧客姓名：遮罩後的（小明 → 小＊） */
const masked = (who: string) => maskName(isPerson(who) ? displayName(who) : who)

/** 預約總覽下面的清單（畫面一），每一列 */
const listRows = (world: World) => world.page.getByRole('table', { name: '預約清單' }).locator('tbody tr')

// ─────────────── 預約總覽 ───────────────

When(re(`${P}打開後台 ${D} 的預約總覽，場地選「(.+)」`), async ({ world }, who: string, date: string, venue: string) => {
  const page = await world.use(who)
  await open(page, `/admin?date=${realDate(date, world.anchor)}`)
  await page.getByRole('combobox', { name: '場地' }).selectOption({ label: venue })
  await expect(page).toHaveURL(new RegExp(`venue_id=${world.venueId(venue)}`))
})

Then('預約總覽由上到下是：', async ({ world }, table: DataTable) => {
  const expected = table.hashes()
  const rows = listRows(world)
  await expect(rows).toHaveCount(expected.length)
  for (const [i, row] of expected.entries()) {
    const cells = rows.nth(i).getByRole('cell')
    await expect(cells.nth(0)).toHaveText(row['時段']!)
    await expect(cells.nth(2)).toHaveText(masked(row['顧客']!))
    await expect(cells.nth(3)).toHaveText(row['狀態']!)
  }
})

Then(re(`預約總覽只有一筆：${P}「(.+)」${D} ${H}，狀態是「(.+)」`), async ({ world }, who: string, venue: string, date: string, hour: string, status: string) => {
  // 日期由網址決定（打開的就是那一天），這裡確認看的是同一天
  await expect(world.page).toHaveURL(new RegExp(`date=${realDate(date, world.anchor)}`))
  const rows = listRows(world)
  await expect(rows).toHaveCount(1)
  const cells = rows.first().getByRole('cell')
  await expect(cells.nth(0)).toHaveText(new RegExp(`^${hourText(Number(hour))}–`))
  await expect(cells.nth(1)).toHaveText(venue)
  await expect(cells.nth(2)).toHaveText(masked(who))
  await expect(cells.nth(3)).toHaveText(status)
})

// ─────────────── 付款記錄 ───────────────

Then(re('這筆付款的付款方式是「(.+)」，有付款時間'), async ({ world }, method: string) => {
  const tradeNo = (await world.actor(world.lastPayer!)).checkouts.at(-1)!.MerchantTradeNo!
  const cells = world.page.getByRole('row').filter({ hasText: tradeNo }).getByRole('cell')
  // 欄位：時間、收據編號、顧客、場地與時段、付款方式、金額、狀態、綠界訂單
  await expect(cells.nth(4)).toHaveText(method)
  await expect(cells.nth(0)).toHaveText(/^\d{2}\/\d{2} \d{2}:\d{2}$/)
})

// ─────────────── 報表 ───────────────

type ReportTotals = { received: number, refunded: number, refunding: number, net: number }

/** 這個月報表現在的數字（直接問 API）。開發模式只算測試帳號的；同一個情境可能已經有別筆付款，所以畫面上的數字是「原本的＋情境做的」 */
async function monthReport(world: World): Promise<ReportTotals> {
  const r = await world.api('王經理', 'GET', `/api/admin/reports?period=month&month=${todayTaipei().slice(0, 7)}`)
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  return r.body as unknown as ReportTotals
}
const baselines = new WeakMap<World, ReportTotals>()

/** 已付款一筆 1 小時的預約（跟「＿已付款預約…」同一條路：送出、前往付款、綠界通知付款成功） */
async function paidBooking(world: World, who: PersonName, venue: string, date: string, hour: number) {
  await ensureMember(world, who)
  const r = await submitBooking(world, who, venue, date, String(hour), '1')
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  await startPayment(world, who)
  await payLatest(world, who)
  expect(world.ecpayReplies.at(-1)).toBe('1|OK')
}

// 收款用 1 小時 $300 的預約湊出來（背景的兩個場地都是每小時 300 元），排在 11/10 的兩個場地。
// 退款成功用一般帳號；處理中用模擬銀行的 998（第一次轉帳逾時，退款停在確認中，算「退款處理中」）
Given(re('這個月收款 \\$([0-9,]+)，其中一筆 \\$(\\d+) 退款成功、另一筆 \\$(\\d+) 退款還在處理中'), async ({ world }, total: string, done: string, pending: string) => {
  const count = Number(total.replace(/,/g, '')) / 300
  expect(Number.isInteger(count) && Number(done) === 300 && Number(pending) === 300, '收款要是 300 的倍數，退款各一筆 $300').toBe(true)
  baselines.set(world, await monthReport(world))

  const venues = ['A 羽球場', 'B 桌球室']
  const people: PersonName[] = ['小明', '小華']
  // 小明都訂 A、小華都訂 B，每兩筆往後一個小時（09:00 起），不會撞到同一格
  for (let i = 0; i < count; i++) await paidBooking(world, people[i % 2]!, venues[i % 2]!, '11/10', 9 + Math.floor(i / 2))

  const cancel = async (who: PersonName, account: string, result: string) => {
    const r = await world.api(who, 'POST', `/api/bookings/${world.lastBooking(who)}/cancel`, { bank_code: '012', account_no: account })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body.refund).toBe(result)
  }
  await cancel('小明', '123456789012', 'succeeded')
  await cancel('小華', '123456789998', 'confirming')
})

/** 報表上某個數字（KPI 卡片），$1,234 → 1234 */
async function kpi(card: Locator): Promise<number> {
  const text = await card.locator('p.font-num').innerText()
  return Number(text.replace(/[$,]/g, ''))
}

Then('報表顯示：', async ({ world }, table: DataTable) => {
  const base = baselines.get(world)
  if (!base) throw new Error('還沒記下報表原本的數字')
  const field: Record<string, keyof ReportTotals> = { 收款: 'received', 已退款: 'refunded', 退款處理中: 'refunding', 淨收入: 'net' }
  const page = world.page
  await expect(page.getByText('淨收入', { exact: true })).toBeVisible()
  for (const row of table.hashes()) {
    const key = field[row['項目']!]
    if (!key) throw new Error(`報表沒有「${row['項目']}」`)
    const card = page.locator('div.shadow-panel').filter({ has: page.getByText(row['項目']!, { exact: true }) })
    await expect(card).toHaveCount(1)
    expect(await kpi(card), row['項目']).toBe(base[key] + Number(row['金額']!.replace(/[$,]/g, '')))
  }
})

When(re(`${P}打開後台的「報表」，選今年`), async ({ world }, who: string) => {
  await ensureMember(world, who)
  const page = await world.use(who)
  await open(page, `/admin/reports?y=${todayTaipei().slice(0, 4)}`)
  await waitHydrated(page)
})

Then(re('營收趨勢的表格有 12 個月，這個月多了收款 \\$([0-9,]+)、已退款 \\$([0-9,]+)'), async ({ world }, received: string, refunded: string) => {
  const base = baselines.get(world)
  if (!base) throw new Error('還沒記下報表原本的數字')
  const panel = world.page.locator('section').filter({ has: world.page.getByRole('heading', { name: '營收趨勢' }) })
  await panel.getByRole('button', { name: '看表格' }).click()
  const rows = panel.locator('tbody tr')
  await expect(rows).toHaveCount(12)
  const cells = rows.nth(Number(todayTaipei().slice(5, 7)) - 1).locator('td')
  const amount = (n: number, more: string) => `$${(n + Number(more.replace(/,/g, ''))).toLocaleString('en-US')}`
  await expect(cells.nth(1)).toHaveText(amount(base.received, received))
  await expect(cells.nth(2)).toHaveText(amount(base.refunded, refunded))
})

When(re(`${P}打開後台的「報表」，選 ${D}`), async ({ world }, who: string, date: string) => {
  await ensureMember(world, who)
  const page = await world.use(who)
  await open(page, `/admin/reports?period=day&date=${realDate(date, world.anchor)}`)
  await waitHydrated(page)
})

Then(re('「(.+)」的使用率是 (\\d+)%'), async ({ world }, venue: string, pct: string) => {
  const item = world.page.getByRole('listitem').filter({ has: world.page.getByText(venue, { exact: true }) })
  await expect(item).toHaveCount(1)
  await expect(item).toContainText(`${pct}%`)
})
