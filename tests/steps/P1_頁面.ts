// P1 頁面與入口（features/P1_頁面與入口.feature），以及個人資料、付款收據頁的步驟（A1 規則 5、C1-1 規則 8）
import { expect, type Page } from '@playwright/test'
import { Given, Then, When } from './fixtures'
import { D, H, P, ensureMember, payLatest, startPayment, submitBooking } from './共用'
import { PEOPLE, check, db, displayName, isPerson, type PersonName } from './support/db'
import { maskName } from '../../shared/utils/mask'
import { realDate } from './support/dates'
import { hourText, open, visibleAction, waitHydrated } from './support/ui'

const re = (s: string) => new RegExp(`^${s}$`)

// ─────────────── 到得了哪一頁 ───────────────

When(re(`${P}從頁尾按「(.+)」`), async ({ world }, who: string, link: string) => {
  const page = await world.use(who)
  await open(page, '/')
  await page.getByRole('contentinfo').getByRole('link', { name: link }).click()
})

Then(re(`${P}在「(.+)」頁`), async ({ world }, who: string, title: string) => {
  const page = (await world.actor(who)).page
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
})

// 「小明看到「加入好友」按鈕」。跟「小明看到「…」」不一樣：這裡要是按鈕或連結，不只是字
Then(re(`${P}看到「(.+)」按鈕`), async ({ world }, who: string, name: string) => {
  await expect(visibleAction((await world.actor(who)).page, name)).toBeVisible()
})

When(re(`${P}按「(取消預約|取消並重新預約|填寫退款帳戶|修改退款帳戶)」`), async ({ world }, who: string, name: string) => {
  await visibleAction((await world.actor(who)).page, name).click()
})

// ─────────────── 個人資料（A1 規則 5） ───────────────

async function openProfile(page: Page) {
  await open(page, '/my/profile')
  await expect(page.getByRole('heading', { level: 1, name: '個人資料' })).toBeVisible()
}

Given(re(`${P}已登入，不是官方帳號好友`), async ({ world }, who: string) => {
  await world.login(who)
  // 小美一開始沒有帳號（共同假資料）：先完成第一次登入
  if (!world.users.has(who)) {
    const r = await world.api(who, 'PUT', '/api/me/profile', { agree: true, name: who, phone: '0912345678' })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    world.users.set(who, Number(r.body.id))
  }
  check(await db.from('users').update({ is_line_friend: false }).eq('id', world.userId(who)), '設成不是好友')
})

When(re(`${P}打開個人資料頁`), async ({ world }, who: string) => {
  await openProfile(await world.use(who))
})

/** 按「編輯」、改一個欄位、按「儲存」 */
async function editProfile(page: Page, field: '姓名' | '手機號碼', value: string) {
  await openProfile(page)
  await page.getByRole('button', { name: '編輯' }).click()
  await page.getByLabel(field, { exact: true }).fill(value)
  await page.getByRole('button', { name: '儲存' }).click()
}

When(re(`${P}在個人資料把姓名改成「(.+)」`), async ({ world }, who: string, name: string) => {
  const page = await world.use(who)
  await editProfile(page, '姓名', name)
  await expect(page.getByText('已經儲存')).toBeVisible()
})

When(re(`${P}在個人資料把手機改成「(.*)」`), async ({ world }, who: string, phone: string) => {
  await editProfile(await world.use(who), '手機號碼', phone)
})

Then(re(`${P}的個人資料姓名是「(.+)」`), async ({ world }, who: string, name: string) => {
  const u = check(await db.from('users').select('name').eq('id', world.userId(who)).single(), '查帳號')
  expect(u.name).toBe(name)
  // 頁首的名字也跟著變，不用重新整理
  await expect((await world.actor(who)).page.getByRole('banner').getByLabel(`已登入：${name}`)).toBeVisible()
})

Then(re(`${P}的手機號碼沒有改變`), async ({ world }, who: string) => {
  const u = check(await db.from('users').select('phone').eq('id', world.userId(who)).single(), '查帳號')
  expect(u.phone).toBe(PEOPLE[who as PersonName].phone)
})

// ─────────────── 付款收據（C1-1 規則 8、A1 規則 5） ───────────────

Given(re(`${P}已付款預約「(.+)」${D} ${H}，收據上的姓名是「(.+)」`), async ({ world }, who: string, venue: string, date: string, hour: string, name: string) => {
  await ensureMember(world, who)
  const r = await submitBooking(world, who, venue, date, hour, '1')
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  await startPayment(world, who)
  await payLatest(world, who)
  expect(await receiptName(world.lastBooking(who as PersonName))).toBe(name)
})

async function receiptName(bookingId: number): Promise<string | null> {
  const rows = check(await db.from('payments').select('receipt_customer_name').eq('booking_id', bookingId).not('receipt_no', 'is', null), '查收據')
  expect(rows).toHaveLength(1)
  return rows[0]!.receipt_customer_name
}

// 資料庫裡的收據姓名沒變，收據頁上顯示的也是原本的姓名
Then(re('那張收據上的姓名還是「(.+)」'), async ({ world }, name: string) => {
  const a = world.current!
  const id = world.lastBooking(a.name)
  expect(await receiptName(id)).toBe(name)
  await open(a.page, `/my/bookings/${id}/receipt`)
  await expect(a.page.locator('article').locator('dt', { hasText: '顧客姓名' }).locator('xpath=following-sibling::dd[1]')).toHaveText(name)
})

When(re(`${P}打開這筆預約的付款收據`), async ({ world }, who: string) => {
  const a = await world.actor(who)
  const page = await world.use(who)
  await open(page, `/my/bookings/${world.lastBooking(a.name)}/receipt`)
  await expect(page.getByRole('heading', { level: 1, name: '付款收據' })).toBeVisible()
})

Then(re(`${P}可以按「列印」`), async ({ world }, who: string) => {
  await expect((await world.actor(who)).page.getByRole('button', { name: '列印' })).toBeEnabled()
})

// ─────────────── 管理後台 ───────────────

const ADMIN_PAGES: Record<string, string> = {
  預約總覽: '/admin', 場地設定: '/admin/venues', 公告: '/admin/announcements', 付款記錄: '/admin/payments',
  退款記錄: '/admin/refunds', 報表: '/admin/reports', 會員管理: '/admin/users', 操作紀錄: '/admin/audit-logs', 排程紀錄: '/admin/exports',
}

When(re(`${P}把網址改成後台`), async ({ world }, who: string) => {
  const page = await world.use(who)
  world.lastStatus = (await page.goto('/admin'))?.status()
})

Then(re(`${P}看到的是找不到頁面`), async ({ world }, who: string) => {
  expect(world.lastStatus).toBe(404)
  // 後台的選單、標題都不能出現
  const page = (await world.actor(who)).page
  await expect(page.getByRole('navigation', { name: '後台選單' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '預約總覽' })).toHaveCount(0)
})

When(re(`${P}直接呼叫後台的 API`), async ({ world }, who: string) => {
  await world.api(who, 'GET', '/api/admin/users')
})

When(re(`${P}打開後台的「(.+)」`), async ({ world }, who: string, name: string) => {
  const path = ADMIN_PAGES[name]
  if (!path) throw new Error(`後台沒有這一頁：${name}`)
  // 還沒登入就先登入（E1 的背景只登入小明）；已經登入的什麼都不做
  await ensureMember(world, who)
  await open(await world.use(who), path)
})

When(re(`${P}打開後台 ${D} 的預約總覽`), async ({ world }, who: string, date: string) => {
  await open(await world.use(who), `/admin?date=${realDate(date, world.anchor)}`)
})

Then(re(`時間軸上「(.+)」有一格「(.+)」${H}–${H}`), async ({ world }, venue: string, label: string, from: string, to: string) => {
  const board = world.page.getByRole('table', { name: '預約時間軸' })
  await expect(board.getByText(venue, { exact: true })).toBeVisible()
  await expect(board.getByText(new RegExp(`${label}\\s*${hourText(Number(from))}–${hourText(Number(to))}`))).toBeVisible()
})

// 「＿」可以是場地（P1）或情境裡的人（D2）。寫人的時候：列表上的姓名是遮罩的（小明 → 小＊，小華也是小＊），
// 所以用這個人最近一次送去綠界的訂單編號找那一列，再確認姓名照遮罩顯示
Then(re('付款記錄有一筆「(.+)」\\$(\\d+)，狀態是「(.+)」，有收據編號'), async ({ world }, who: string, amount: string, status: string) => {
  const tradeNo = isPerson(who) ? (await world.actor(who)).checkouts.at(-1)?.MerchantTradeNo : undefined
  if (isPerson(who) && !tradeNo) throw new Error(`${who}還沒有前往付款`)
  const row = world.page.getByRole('row').filter({ hasText: tradeNo ?? who })
  if (isPerson(who)) await expect(row).toContainText(maskName(displayName(who)))
  await expect(row).toHaveCount(1)
  await expect(row).toContainText(`$${Number(amount).toLocaleString('en-US')}`)
  await expect(row).toContainText(status)
  await expect(row).toContainText(/R\d{8}-\d{4}/)
})

When(re(`${P}查看電話「(.+)」的會員`), async ({ world }, who: string, phone: string) => {
  const page = (await world.actor(who)).page
  await waitHydrated(page)
  await page.getByRole('row').filter({ hasText: phone }).getByRole('button', { name: '查看' }).click()
  await expect(page).toHaveURL(/[?&]id=\d+/)
})

// 手機的會員資料在列表下面：按「查看」後要自己捲過去，焦點也跟著移（12/22）；電腦左右並排，本來就看得到
Then('會員的完整資料就在畫面上', async ({ world }) => {
  await expect(world.page.getByText('預約次數')).toBeInViewport()
  const stacked = await world.page.evaluate(() => !window.matchMedia('(min-width: 80rem)').matches)
  if (stacked) await expect.poll(() => world.page.evaluate(() => document.activeElement?.textContent?.includes('預約次數'))).toBe(true)
})

// ─────────────── 規則 5：讀不到資料 ───────────────
// 只讓瀏覽器收到 500，不動真的伺服器。第一次打開網址是伺服器端先讀好資料，攔不到，所以都從站內的連結點過去。

/** 讓這個瀏覽器讀 path 時收到 500，直到「伺服器恢復正常」 */
export async function failReads(page: Page, path: string) {
  await page.route(url => url.pathname === path, route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"statusCode":500}' }))
}

When(re(`${P}從後台選單打開「會員管理」，但伺服器讀不到`), async ({ world }, who: string) => {
  const page = await world.use(who)
  await open(page, '/admin')
  await failReads(page, '/api/admin/users')
  await page.getByRole('navigation', { name: '後台選單' }).getByRole('link', { name: '會員管理' }).click()
})

When(re(`${P}從我的預約打開這筆預約，但伺服器讀不到`), async ({ world }, who: string) => {
  const page = await world.use(who)
  const id = world.lastBooking(who as PersonName)
  await open(page, '/my/bookings')
  await failReads(page, `/api/bookings/${id}`)
  await page.locator(`a[href="/my/bookings/${id}"]`).first().click()
})

When(re(`伺服器恢復正常，${P}按「重新讀取」`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await page.unrouteAll()
  await page.getByRole('button', { name: '重新讀取' }).click()
})

When(re(`${P}打開不存在的網址`), async ({ world }, who: string) => {
  const page = await world.use(who)
  expect((await page.goto('/no-such-page'))?.status()).toBe(404)
})
