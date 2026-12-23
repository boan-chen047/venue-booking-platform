// B3 我的預約（features/B3_我的預約.feature）
import { expect, type Locator, type Page } from '@playwright/test'
import type { DataTable } from 'playwright-bdd'
import { Given, Then, When, type World } from './fixtures'
import { BOOKING_STATUS, D, H, P } from './共用'
import { check, db, type PersonName } from './support/db'
import { realDate } from './support/dates'
import { hourText, open, visibleAction, waitHydrated } from './support/ui'

const re = (s: string) => new RegExp(`^${s}$`)
const SECTION = '(正在進行|已完成)'
const HOUR_MS = 3600e3

// ─────────────── 準備資料 ───────────────

/**
 * 直接寫一筆預約進資料庫。場次已經過去的預約沒辦法用「送出預約」建（會被時間規則擋下），
 * 取消中、待退款也還沒有畫面可以操作，所以這幾種都用這個方式準備。
 * 送出時間一律設成 1 小時前，只有待付款設成現在（還在保留中，D1「還有預約的場地不能停用」）；其他狀態不看這個時間。
 * 取消中的預約還占著時段（退款成功才釋放），所以也寫進時段表（D1：取消中要真的占著時段才算衝突）。
 */
async function insertBooking(world: World, who: string, status: string, venue: string, date: string, hour: number, hours: number): Promise<number> {
  const code = BOOKING_STATUS[status]
  if (!code) throw new Error(`沒有這個預約狀態：${status}`)
  const created = new Date(code === 'pending' ? Date.now() : Date.now() - HOUR_MS)
  const row = check(await db.from('bookings').insert({
    user_id: world.userId(who),
    venue_id: world.venueId(venue),
    date: realDate(date, world.anchor),
    start_hour: hour,
    hours,
    price_per_hour: 300,
    amount: 300 * hours,
    status: code,
    created_at: created.toISOString(),
    expires_at: new Date(created.getTime() + 15 * 60e3).toISOString(),
    ...(['paid', 'cancelling', 'refund_pending'].includes(code) && { paid_at: created.toISOString() }),
    ...(code === 'cancelled' && { cancelled_at: created.toISOString(), cancelled_by: 'customer' }),
  }).select('id').single(), '建預約')
  ;(await world.actor(who)).bookingIds.push(row.id)
  if (code === 'cancelling') {
    check(await db.from('booking_slots').insert(Array.from({ length: hours }, (_, i) => ({
      venue_id: world.venueId(venue), date: realDate(date, world.anchor), hour: hour + i, booking_id: row.id,
    }))), '占住取消中的時段')
  }
  return row.id
}

Given(re(`${P}有一筆「(.+)」的預約「(.+)」${D} ${H} 共 (\\d) 小時`), async ({ world }, who: string, status: string, venue: string, date: string, hour: string, hours: string) => {
  await insertBooking(world, who, status, venue, date, Number(hour), Number(hours))
})

// 21 筆都是已付款、場次在昨天以前：每天一筆，從昨天往回排
Given(re(`${P}有 (\\d+) 筆已經結束的預約`), async ({ world }, who: string, n: string) => {
  const anchor = Date.parse(`${world.anchor}T00:00:00Z`)
  for (let i = 1; i <= Number(n); i++) {
    const day = new Date(anchor - i * 24 * HOUR_MS).toISOString().slice(0, 10)
    await insertBooking(world, who, '已付款', 'A 羽球場', day, 18, 1)
  }
})

// ─────────────── 打開頁面 ───────────────

When(re(`${P}打開我的預約(?:的「${SECTION}」)?`), async ({ world }, who: string, section?: string) => {
  const page = await world.use(who)
  // 沒登入時伺服器會一路轉址到 LINE（/my/bookings → /api/auth/line → LINE）。Playwright 攔不到「轉址途中」的請求，
  // 會真的連到 LINE；所以這一頁的轉址改成由瀏覽器自己跳，下一站 /api/auth/line 就會被 fixtures.ts 的替身接住。
  await page.route('**/my/bookings*', async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback()
    const r = await route.fetch({ maxRedirects: 0 })
    const to = r.headers().location
    if (r.status() < 300 || r.status() >= 400 || !to) return route.fulfill({ response: r })
    await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<!doctype html><script>location.replace(${JSON.stringify(to)})</script>` })
  })
  await page.goto(`/my/bookings${section === '已完成' ? '?section=done' : ''}`)
  // 等到「我的預約」或 LINE 登入頁出現；是我的預約的話再等 Vue 接手，之後的按鈕才按得動
  const mine = page.getByRole('heading', { level: 1, name: '我的預約' })
  await expect(mine.or(page.getByRole('heading', { name: 'LINE 登入（測試替身）' }))).toBeVisible()
  if (await mine.isVisible()) await waitHydrated(page)
})

// 直接帶篩選條件打開（12/07 拿掉狀態篩選後，要做出「篩選後沒有符合的」只能用網址帶一個沒有預約的場地）
When(re(`${P}打開我的預約，網址只看「(.+)」`), async ({ world }, who: string, venue: string) => {
  const page = await world.use(who)
  await open(page, `/my/bookings?venue_id=${world.venueId(venue)}`)
  await expect(page.getByRole('heading', { level: 1, name: '我的預約' })).toBeVisible()
  await waitHydrated(page)
})

// 頁首的會員選單：我的預約、付／退款（12/06）、個人資料；管理者多一個管理後台。11/30 起直接排在頂端列，不用先點名字展開
When(re(`${P}從頁首的選單按「(我的預約|付／退款|個人資料|管理後台)」`), async ({ world }, who: string, item: string) => {
  const page = await world.use(who)
  await open(page, '/')
  await page.getByRole('banner').getByRole('navigation', { name: '會員選單' }).getByRole('link', { name: item }).click()
})

Then(re(`${P}在我的預約的「${SECTION}」`), async ({ world }, who: string, section: string) => {
  const page = (await world.actor(who)).page
  await expect(page).toHaveURL(/\/my\/bookings(\?|$)/)
  await expect(page.getByRole('heading', { level: 1, name: '我的預約' })).toBeVisible()
  await expect(tab(page, section)).toHaveAttribute('aria-selected', 'true')
})

When(re(`${P}把網址改成${P}那筆預約的明細`), async ({ world }, who: string, owner: string) => {
  const page = await world.use(who)
  await page.goto(`/my/bookings/${world.lastBooking(owner as PersonName)}`)
})

When(re(`${P}重新整理`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await page.reload()
  await waitHydrated(page)
})

Then(re(`${P}的預約明細(?:不再顯示「([^」]+)」，)?顯示「([^」]+)」`), async ({ world }, who: string, previous: string | undefined, text: string) => {
  const a = await world.actor(who)
  await open(a.page, `/my/bookings/${world.lastBooking(a.name)}`)
  const main = a.page.getByRole('main')
  await expect(main.getByRole('heading', { level: 1, name: '預約明細', exact: true })).toBeVisible()
  await expect(main.getByText(text)).toBeVisible()
  if (previous) await expect(main.getByText(previous)).toBeHidden()
})

// ─────────────── 列表 ───────────────

const tab = (page: Page, section: string) => page.getByRole('tab', { name: new RegExp(`^${section}`) })
/** 目前這一區的每一筆預約 */
const items = (page: Page) => page.getByRole('main').getByRole('listitem')

/** 切到某一區，等那一區的資料出來 */
async function showSection(page: Page, section: string) {
  await expect(page.getByRole('heading', { level: 1, name: '我的預約' })).toBeVisible()
  const t = tab(page, section)
  if ((await t.getAttribute('aria-selected')) !== 'true') {
    // 伺服器先送來的畫面按鈕還沒有反應，等 Vue 接手再按
    await waitHydrated(page)
    await t.click()
  }
  await expect(t).toHaveAttribute('aria-selected', 'true')
  await expect(page).toHaveURL(section === '已完成' ? /section=done/ : /^(?!.*section=done)/)
}

/** 畫面上一筆預約的樣子：「11 月」「10」＋場地＋「18:00–19:00」 */
function matchItem(world: World, venue: string, date: string, hour: number, hours?: number): RegExp {
  const [, m, d] = realDate(date, world.anchor).split('-').map(Number)
  const end = hours ? `–${hourText(hour + hours)}` : '–'
  return new RegExp(`${m} 月\\s*${d}\\s*週.[\\s\\S]*${venue}[\\s\\S]*${hourText(hour)}${end}`)
}

Then(re(`「${SECTION}」有「(.+)」${D} ${H} 共 (\\d) 小時，狀態是「(.+)」`), async ({ world }, section: string, venue: string, date: string, hour: string, hours: string, status: string) => {
  const page = world.page
  await showSection(page, section)
  const item = items(page).filter({ hasText: matchItem(world, venue, date, Number(hour), Number(hours)) })
  await expect(item).toHaveCount(1)
  await expect(item.getByText(status, { exact: true })).toBeVisible()
  world.item = item
})

Then(re(`「${SECTION}」沒有任何預約`), async ({ world }, section: string) => {
  const page = world.page
  await showSection(page, section)
  await expect(page.getByText(section === '已完成' ? '還沒有已完成的預約' : '目前沒有正在進行的預約')).toBeVisible()
  await expect(items(page)).toHaveCount(0)
})

Then(re(`「${SECTION}」由上到下是：`), async ({ world }, section: string, table: DataTable) => {
  const page = world.page
  await showSection(page, section)
  const rows = table.hashes()
  await expect(items(page)).toHaveCount(rows.length)
  for (const [i, r] of rows.entries()) {
    await expect(items(page).nth(i)).toHaveText(matchItem(world, r['場地']!, r['日期']!, Number(r['時間']!.slice(0, 2))))
  }
})

Then(re('分區標籤是「(.+)」和「(.+)」'), async ({ world }, a: string, b: string) => {
  await expect(world.page.getByRole('tab')).toHaveText([a, b])
})

Then(re('這一頁有 (\\d+) 筆預約'), async ({ world }, n: string) => {
  await expect(items(world.page)).toHaveCount(Number(n))
})

When(re(`${P}按第 (\\d+) 頁`), async ({ world }, who: string, n: string) => {
  const page = (await world.actor(who)).page
  await page.getByRole('navigation', { name: '分頁' }).getByRole('button', { name: `第 ${n} 頁` }).click()
  await expect(page).toHaveURL(new RegExp(`page=${n}`))
})

// ─────────────── 篩選 ───────────────

When(re(`${P}把「(狀態|場地)」篩選成「(.+)」`), async ({ world }, who: string, field: string, label: string) => {
  const page = (await world.actor(who)).page
  await waitHydrated(page)
  await page.getByRole('combobox', { name: field }).selectOption({ label })
  await expect(page).toHaveURL(field === '狀態' ? /status=/ : /venue_id=/)
})

When(re(`${P}把月份篩選成 ${D} 那個月`), async ({ world }, who: string, date: string) => {
  const page = (await world.actor(who)).page
  const month = realDate(date, world.anchor).slice(0, 7)
  await waitHydrated(page)
  await page.getByRole('combobox', { name: '月份' }).selectOption(month)
  await expect(page).toHaveURL(new RegExp(`month=${month}`))
})

When(re(`${P}按「清除篩選」`), async ({ world }, who: string) => {
  await visibleAction((await world.actor(who)).page, '清除篩選').click()
})

// ─────────────── 一筆預約 ───────────────

function currentItem(world: World): Locator {
  if (!world.item) throw new Error('前面要先有「「＿」有「＿」…，狀態是「＿」」的步驟，才知道「這筆預約」是哪一筆')
  return world.item
}

// [^」]：只抓到第一個「」，不會把下面那句「…，有「繼續付款」」也吃進來
Then(re('這筆預約顯示「([^」]+)」'), async ({ world }, text: string) => {
  await expect(currentItem(world)).toContainText(text)
})

When(re(`${P}點這筆預約`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  // 「打開「已完成」再點」的寫法前面沒有指定哪一筆，就點第一筆
  const target = world.item ?? items(page).first()
  await target.getByRole('link').first().click() // 第一個連結是整筆，後面的是「取消預約」
  await expect(page.getByRole('heading', { level: 1, name: '預約明細' })).toBeVisible()
})

Then(re(`${P}在這筆預約的明細，可以按「前往付款」`), async ({ world }, who: string) => {
  const a = await world.actor(who)
  await expect(a.page).toHaveURL(new RegExp(`/my/bookings/${world.lastBooking(a.name)}$`))
  await expect(visibleAction(a.page, '前往付款')).toBeVisible()
})

Then(re(`${P}在這筆預約的明細，沒有任何操作按鈕`), async ({ world }, who: string) => {
  const a = await world.actor(who)
  await expect(a.page).toHaveURL(new RegExp(`/my/bookings/${world.lastBooking(a.name)}$`))
  // 明細的內容區（不含頁首、頁尾）沒有按鈕
  await expect(a.page.getByRole('main').getByRole('button')).toHaveCount(0)
})

// ─────────────── 列表上直接取消（12/23）───────────────

const itemOf = (page: Page, venue: string) => items(page).filter({ hasText: venue })
const cancelLink = (page: Page, venue: string) => itemOf(page, venue).getByRole('link', { name: /^取消預約/ })

When(re(`${P}按「(.+)」那一筆的「取消預約」`), async ({ world }, who: string, venue: string) => {
  await cancelLink((await world.actor(who)).page, venue).click()
})

Then(re(`${P}在「(.+)」那一筆的取消畫面`), async ({ world }, who: string, venue: string) => {
  const page = (await world.actor(who)).page
  await expect(page.getByRole('heading', { level: 1, name: '取消並退款' })).toBeVisible()
  await expect(page.getByRole('main')).toContainText(venue)
})

Then(re('「(.+)」那一筆沒有「取消預約」'), async ({ world }, venue: string) => {
  await expect(itemOf(world.page, venue)).toHaveCount(1)
  await expect(cancelLink(world.page, venue)).toHaveCount(0)
})

// ─────────────── B1：首頁卡片的「繼續付款」（12/07 起連到付／退款）───────────────

When(re(`${P}按「(.+)」的「繼續付款」`), async ({ world }, who: string, venue: string) => {
  const page = (await world.actor(who)).page
  await page.locator('article').filter({ has: page.getByRole('heading', { name: venue, exact: true }) }).getByRole('link', { name: '繼續付款' }).click()
})

// 12/07 起待付款在付／退款的「付款」區，那裡直接有「前往付款」
Then(re(`${P}看到這筆預約，可以前往付款`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await expect(page).toHaveURL(/\/my\/payments(\?|$)/)
  await expect(items(page)).toHaveCount(1)
  await expect(items(page).first().getByRole('button', { name: '前往付款', exact: true })).toBeVisible()
})
