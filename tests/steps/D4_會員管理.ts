// D4 會員管理（features/D4_會員管理.feature）：查會員和他的預約、付款、退款明細（12/23），停權、解除停權、提前解除禁約。
// 管理者的操作都在後台「會員管理」的畫面上做（按鈕、填原因、確認視窗）；「直接呼叫後台的 API」才打 API。
import { expect, type Page } from '@playwright/test'
import { Given, Then, When, type World } from './fixtures'
import { D, H, P } from './共用'
import { PEOPLE, check, db, type PersonName } from './support/db'
import { realDate } from './support/dates'
import { hourText, open, waitHydrated } from './support/ui'
import { maskPhone } from '../../shared/utils/mask'
import { formatSlotDate } from '../../shared/utils/slot'

const re = (s: string) => new RegExp(`^${s}$`)

/** 管理者打開某位會員的資料（右邊的面板），等畫面可以按 */
async function memberPage(world: World, admin: string, member: string): Promise<Page> {
  const page = await world.use(admin)
  await open(page, `/admin/users?id=${world.userId(member)}`)
  const u = check(await db.from('users').select('name').eq('id', world.userId(member)).single(), '查會員')
  await expect(page.getByRole('heading', { name: u.name ?? '已刪除帳號', exact: true })).toBeVisible()
  await waitHydrated(page)
  return page
}

// ─────────────── 規則 1：查會員、看他的紀錄 ───────────────

/** 會員列表上的一列：姓名、電話都遮罩了，用遮罩後的電話認（每個測試帳號的電話末碼不同） */
const memberRow = (page: Page, member: string) => page.getByRole('row').filter({ hasText: maskPhone(PEOPLE[member as PersonName].phone) })

When(re(`${P}在會員管理搜尋「(.+)」`), async ({ world }, admin: string, keyword: string) => {
  const page = await world.use(admin)
  await open(page, '/admin/users')
  await page.getByRole('searchbox', { name: '姓名或電話' }).fill(keyword)
  await page.getByRole('button', { name: '搜尋' }).click()
  await expect(page).toHaveURL(/[?&]q=/)
})

Then(re(`搜尋結果有${P}`), async ({ world }, member: string) => {
  await expect(memberRow(world.page, member)).toHaveCount(1)
})

When(re(`${P}點${P}`), async ({ world }, _admin: string, member: string) => {
  await memberRow(world.page, member).getByRole('button', { name: '查看' }).click()
  await expect(world.page.getByRole('heading', { name: member, exact: true })).toBeVisible()
})

/** 切到「預約」「付款」「退款」分頁，回傳唯一的那一筆；分頁上的數字也要是 1 */
async function onlyRecord(page: Page, tab: '預約' | '付款' | '退款') {
  await page.getByRole('tab', { name: `${tab} 1`, exact: true }).click()
  const panel = page.getByRole('tabpanel', { name: `${tab} 1`, exact: true })
  await expect(panel.getByRole('listitem')).toHaveCount(1)
  return panel.getByRole('listitem')
}

Then(re(`${P}看到${P}的預約「(.+)」${D} ${H}「(.+)」、一筆 \\$(\\d+) 的付款，未付款次數是 (\\d)`), async ({ world }, _admin: string, member: string, venue: string, date: string, hour: string, status: string, amount: string, unpaid: string) => {
  const page = world.page
  const slot = `${formatSlotDate(realDate(date, world.anchor))} ${hourText(Number(hour))}`
  const booking = await onlyRecord(page, '預約')
  for (const text of [venue, slot, status]) await expect(booking).toContainText(text)
  const payment = await onlyRecord(page, '付款')
  const p = check(await db.from('payments').select('receipt_no').eq('booking_id', world.lastBooking(member as PersonName)).single(), '查付款')
  for (const text of [`$${amount}`, venue, slot, '已付款', p.receipt_no!]) await expect(payment).toContainText(text)
  await expect(page.getByRole('tab', { name: '退款 0', exact: true })).toBeVisible()
  await expect(page.locator('dl').filter({ hasText: '本月未付款' })).toContainText(`${unpaid} 次（`)
})

Then(re(`${P}看到${P}一筆 \\$(\\d+) 的退款「(.+)」，帳號顯示「(.+)」`), async ({ world }, _admin: string, member: string, amount: string, status: string, account: string) => {
  const refund = await onlyRecord(world.page, '退款')
  const r = check(await db.from('refunds').select('refund_receipt_no').eq('booking_id', world.lastBooking(member as PersonName)).single(), '查退款')
  for (const text of [`$${amount}`, status, account, r.refund_receipt_no!]) await expect(refund).toContainText(text)
  // 完整帳號不能出現在畫面上
  await expect(world.page.getByText('123456789012')).toHaveCount(0)
})

const suspendNotice = (page: Page) => page.getByTestId('suspend-notice')

When(re(`${P}打開${P}的會員資料(，按「停權」)?`), async ({ world }, admin: string, member: string, press?: string) => {
  const page = await memberPage(world, admin, member)
  if (press) await page.getByRole('button', { name: '停權', exact: true }).click()
})

When(re(`${P}沒填原因`), async ({ world }, _who: string) => {
  await world.page.getByLabel('停權原因（必填）').fill('')
})

When(re(`${P}停權${P}，原因「(.+)」`), async ({ world }, admin: string, member: string, reason: string) => {
  const page = await memberPage(world, admin, member)
  await page.getByRole('button', { name: '停權', exact: true }).click()
  await page.getByLabel('停權原因（必填）').fill(reason)
  await page.getByRole('button', { name: '確認停權' }).click()
  await expect(suspendNotice(page)).toContainText(reason)
})

// E3 的例子「王經理解除小明的停權」「提前解除小明的禁約」沒有先寫「小明被停權／被禁約」：
// 還沒有的話先直接寫進資料庫（不經過後台，不會多一筆操作紀錄），再到畫面上解除
When(re(`${P}解除${P}的停權`), async ({ world }, admin: string, member: string) => {
  const u = check(await db.from('users').select('suspended_at').eq('id', world.userId(member)).single(), '查會員')
  if (!u.suspended_at) check(await db.from('users').update({ suspended_at: new Date().toISOString(), suspend_reason: '測試：先停權' }).eq('id', world.userId(member)), '先停權')
  const page = await memberPage(world, admin, member)
  const done = page.waitForResponse(r => r.url().endsWith('/unsuspend') && r.request().method() === 'POST')
  await page.getByRole('button', { name: '解除停權' }).click()
  expect((await done).status()).toBe(200)
  await expect(suspendNotice(page)).toBeHidden()
  await expect(page.getByRole('button', { name: '停權', exact: true })).toBeVisible()
})

When(re(`${P}提前解除${P}的禁約`), async ({ world }, admin: string, member: string) => {
  const u = check(await db.from('users').select('banned_until').eq('id', world.userId(member)).single(), '查會員')
  if (!u.banned_until || Date.parse(u.banned_until) <= Date.now()) {
    check(await db.from('users').update({ banned_until: new Date(Date.now() + 7 * 24 * 3600e3).toISOString(), ban_reason: 'unpaid' }).eq('id', world.userId(member)), '先禁約')
  }
  const page = await memberPage(world, admin, member)
  await page.getByRole('button', { name: '提前解除禁約' }).click()
  // 確認視窗開著時，後面的畫面對螢幕報讀軟體是藏起來的，所以等 API 回來、視窗關掉再看按鈕
  const done = page.waitForResponse(r => r.url().endsWith('/lift-ban') && r.request().method() === 'POST')
  await page.getByTestId('confirm-dialog').getByRole('button', { name: '確定解除' }).click()
  expect((await done).status()).toBe(200)
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '提前解除禁約' })).toHaveCount(0)
})

When(re(`${P}從${P}的資料換到${P}，按「提前解除禁約」，還沒確認就按上一頁`), async ({ world }, admin: string, first: string, second: string) => {
  const page = await world.use(admin)
  const firstUrl = `/admin/users?id=${world.userId(first)}&q=${encodeURIComponent(second)}`
  await open(page, firstUrl)
  await expect(page.getByRole('heading', { name: first, exact: true })).toBeVisible()
  await waitHydrated(page)
  await memberRow(page, second).getByRole('button', { name: '查看' }).click()
  await expect(page.getByRole('heading', { name: second, exact: true })).toBeVisible()
  await page.getByRole('button', { name: '提前解除禁約' }).click()
  await expect(page.getByTestId('confirm-dialog')).toContainText(second)
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`[?&]id=${world.userId(first)}(&|$)`))
})

Then(re(`確認視窗關掉了，畫面是${P}的資料`), async ({ world }, member: string) => {
  await expect(world.page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(world.page.getByRole('heading', { name: member, exact: true })).toBeVisible()
})

Given(re('另一位管理者「(李主任)」'), async ({ world }, who: string) => {
  const p = PEOPLE[who as '李主任']
  const row = check(await db.from('users').insert({
    line_user_id: p.lineUserId, line_display_name: who, name: who, phone: p.phone, role: 'admin', privacy_agreed_at: new Date().toISOString(),
  }).select('id').single(), '建另一位管理者')
  world.users.set(who, row.id)
})

When(re(`${P}直接呼叫後台的 API 停權${P}`), async ({ world }, admin: string, member: string) => {
  await world.api(admin, 'POST', `/api/admin/users/${world.userId(member)}/suspend`, { reason: '測試：直接呼叫 API' })
})
