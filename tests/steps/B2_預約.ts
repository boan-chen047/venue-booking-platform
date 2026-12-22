// B2 預約：選時段頁（features/B2-1_選時段與送出檢查.feature、B2-2_鎖定與保留.feature）
// 和預約明細頁、前往付款的共用步驟（C1 也會用到）。
import { expect, type Page } from '@playwright/test'
import { Given, Then, When, type World } from './fixtures'
import { failReads } from './P1_頁面'
import { D, H, P } from './共用'
import { check, db, type PersonName } from './support/db'
import { realDate, zhDate } from './support/dates'
import { dateOptions, venueRange } from '../../shared/utils/slot'
import { ECPAY_ORIGIN } from './support/ecpay'
import { hourText, open, slotButton, visibleAction } from './support/ui'

const re = (s: string) => new RegExp(`^${s}$`)

async function openBookPage(world: World, who: string, venue: string, date: string) {
  const page = await world.use(who)
  await open(page, `/venues/${world.venueId(venue)}/book?date=${realDate(date, world.anchor)}`)
  await expect(page.getByRole('heading', { level: 1, name: '選時段' })).toBeVisible()
}

Given(re(`${P}還沒登入，正在看「(.+)」${D} 的選時段畫面`), async ({ world }, who: string, venue: string, date: string) => {
  await openBookPage(world, who, venue, date)
})

Given(re(`${P}(?:正在看|打開)「(.+)」${D} 的選時段畫面`), async ({ world }, who: string, venue: string, date: string) => {
  await openBookPage(world, who, venue, date)
})

/** 時段格（只算選時段頁裡的） */
const slots = (page: Page) => page.getByRole('button', { name: /^\d{2}:00 / })

When(re(`${P}點 ${H}`), async ({ world }, who: string, hour: string) => {
  const page = await world.use(who)
  await slotButton(page, Number(hour)).click()
  await expect(slotButton(page, Number(hour))).toHaveAttribute('aria-pressed', 'true')
})

When(re(`${P}點 ${H}，再點 ${H}`), async ({ world }, who: string, a: string, b: string) => {
  const page = await world.use(who)
  await slotButton(page, Number(a)).click()
  await expect(slotButton(page, Number(a))).toHaveAttribute('aria-pressed', 'true')
  await slotButton(page, Number(b)).click()
})

/** 按送出。成功會跳到綠界（替身），失敗會留在這頁顯示原因 */
async function pressSubmit(world: World, who: string) {
  const a = await world.actor(who)
  world.current = a
  const before = a.checkouts.length
  await visibleAction(a.page, /^送出並(前往)?付款$/).click()
  // 等結果：跳去綠界，或是出現錯誤提示（NoticeBox 的錯誤是 role="alert"）
  await expect(a.page.getByRole('heading', { name: '綠界付款頁（測試替身）' }).or(a.page.getByRole('alert')).first()).toBeVisible()
  if (a.checkouts.length > before) {
    world.lastPayer = a.name
    const no = a.checkouts.at(-1)!.MerchantTradeNo!
    const p = check(await db.from('payments').select('booking_id').eq('merchant_trade_no', no).single(), '查付款')
    a.bookingIds.push(p.booking_id)
  }
}

When(re(`${P}點 ${H}，按送出`), async ({ world }, who: string, hour: string) => {
  const page = await world.use(who)
  await slotButton(page, Number(hour)).click()
  await expect(slotButton(page, Number(hour))).toHaveAttribute('aria-pressed', 'true')
  await pressSubmit(world, who)
})

When(re(`${P}按送出`), async ({ world }, who: string) => {
  await pressSubmit(world, who)
})

When(re(`${P}按「登入並送出」`), async ({ world }, who: string) => {
  await visibleAction(await world.use(who), '登入並送出').click()
})

Then(re(`日期最遠到 ${D}，沒有 ${D}`), async ({ world }, last: string, after: string) => {
  const days = world.page.getByRole('button', { name: /^\d{2}\/\d{2}（.）$/ })
  // 這個場地今天最後一場過了截止就不列今天，只剩 29 天。11/30 起用這個場地自己的開放時間算（原本寫死 09:00～21:00）
  const venueId = Number(/\/venues\/(\d+)/.exec(world.page.url())?.[1])
  const venue = check(await db.from('venues').select('open_hour, close_hour').eq('id', venueId).single(), '查場地開放時間')
  await expect(days).toHaveCount(dateOptions(new Date(), venueRange(venue)).length)
  const fmt = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}`
  await expect(days.last()).toHaveAccessibleName(new RegExp(`^${fmt(realDate(last, world.anchor))}（`))
  await expect(world.page.getByRole('button', { name: new RegExp(`^${fmt(realDate(after, world.anchor))}（`) })).toHaveCount(0)
})

Then(re(`選好的時段是 ${H}–${H}（(\\d) 小時），金額 \\$(\\d+)`), async ({ world }, from: string, to: string, hours: string, amount: number) => {
  const page = world.page
  await expect(page.getByText(`${hourText(Number(from))}–${hourText(Number(to))}（${hours} 小時）`)).toBeVisible()
  for (let h = Number(from); h < Number(to); h++) await expect(slotButton(page, h)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('金額', { exact: true }).locator('..')).toContainText(`$${Number(amount).toLocaleString('en-US')}`)
})

Then(re(`${H} 顯示「(.+)」，不能點`), async ({ world }, hour: string, label: string) => {
  const b = slotButton(world.page, Number(hour))
  await expect(b).toHaveAccessibleName(`${hourText(Number(hour))} ${label}`)
  await expect(b).toBeDisabled()
})

Then(re(`時段從 ${H} 到 ${H}，共 (\\d+) 個`), async ({ world }, from: string, to: string, n: number) => {
  const s = slots(world.page)
  await expect(s).toHaveCount(Number(n))
  await expect(s.first()).toHaveAccessibleName(new RegExp(`^${hourText(Number(from))} `))
  await expect(s.last()).toHaveAccessibleName(new RegExp(`^${hourText(Number(to))} `))
})

Then(re('每個時段都顯示「(.+)」，不能點'), async ({ world }, label: string) => {
  const s = slots(world.page)
  await expect(s.first()).toBeVisible()
  for (const b of await s.all()) {
    await expect(b).toHaveAccessibleName(new RegExp(` ${label}$`))
    await expect(b).toBeDisabled()
  }
})

Then(re(`${P}看到禁約到 ${D} 為止`), async ({ world }, who: string, date: string) => {
  await expect((await world.actor(who)).page.getByText(`到 ${zhDate(realDate(date, world.anchor))} 為止`)).toBeVisible()
})

// ─────────────── 預約明細、前往付款（C1 也用） ───────────────

When(re(`${P}打開這筆預約的明細(，按「前往付款」)?`), async ({ world }, who: string, pay?: string) => {
  const a = await world.actor(who)
  const page = await world.use(who)
  await open(page, `/my/bookings/${world.lastBooking(a.name)}`)
  await expect(page.getByRole('heading', { level: 1, name: '預約明細' })).toBeVisible()
  if (!pay) return
  const before = a.checkouts.length
  await visibleAction(page, '前往付款').click()
  await expect(page.getByRole('heading', { name: '綠界付款頁（測試替身）' })).toBeVisible()
  expect(a.checkouts.length).toBe(before + 1)
  world.lastPayer = a.name
})

Then(re(`${P}被帶到綠界付款頁，金額 \\$(\\d+)`), async ({ world }, who: string, amount: number) => {
  const a = await world.actor(who)
  await expect(a.page).toHaveURL(new RegExp(`^${ECPAY_ORIGIN}/Cashier/AioCheckOut/V5`))
  await expect(a.page.getByRole('heading', { name: '綠界付款頁（測試替身）' })).toBeVisible()
  expect(a.checkouts.at(-1)?.TotalAmount).toBe(String(amount))
})

Then(re(`畫面上(有|沒有)「(.+)」按鈕`), async ({ world }, has: string, name: string) => {
  const b = world.page.getByRole('button', { name, exact: true }).filter({ visible: true })
  // 等明細載完（狀態標籤出現）再判斷
  await expect(world.page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(b).toHaveCount(has === '有' ? 1 : 0)
})

Then(re(`${P}的預約保留到送出後 15 分鐘`), async ({ world }, who: string) => {
  const b = check(await db.from('bookings').select('created_at, expires_at').eq('id', world.lastBooking(who as PersonName)).single(), '查預約')
  expect(Date.parse(b.expires_at) - Date.parse(b.created_at)).toBe(15 * 60e3)
})

When(re(`${P}繞過畫面，直接要求前往付款`), async ({ world }, who: string) => {
  await world.api(who, 'POST', `/api/bookings/${world.lastBooking(who as PersonName)}/payments`)
})

// ─────────────── 說明看不看得到、讀不到時段（12/22）───────────────

Then(re('這段說明就在畫面上，可以按「(.+)」'), async ({ world }, link: string) => {
  const notice = world.page.getByRole('alert').filter({ hasText: '還沒付款' })
  await expect(notice).toBeInViewport({ ratio: 1 })
  // 沒有被底部固定列蓋住：說明正中央那一點，最上層就是說明自己
  await expect.poll(() => notice.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 4))
  })).toBe(true)
  await notice.getByRole('link', { name: link }).click()
  await expect(world.page).toHaveURL(url => url.pathname === '/my/payments')
})

When(re(`${P}換一天，但伺服器讀不到時段`), async ({ world }, who: string) => {
  const page = await world.use(who)
  await failReads(page, `/api/venues/${world.venueId('A 羽球場')}/slots`)
  await page.locator('.day[aria-pressed="false"]').last().click()
})

Then(re(`${P}看得到這天的時段`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await expect(slotButton(page, 18)).toBeVisible()
  await expect(page.getByTestId('load-failed')).toHaveCount(0)
})
