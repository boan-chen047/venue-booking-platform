// A1 LINE 登入與第一次登入（features/A1_LINE登入與第一次登入.feature）
import { expect, type Page } from '@playwright/test'
import { Given, Then, When } from './fixtures'
import { D, H, P, submitBooking } from './共用'
import { PEOPLE, check, db, displayName, type PersonName } from './support/db'
import { realDate } from './support/dates'
import { card, chooseSlot, open, slotButton, visibleAction } from './support/ui'

const re = (s: string) => new RegExp(`^${s}$`)
const loginButton = (page: Page) => page.getByRole('banner').getByRole('button', { name: '登入' })
const privacy = (page: Page) => page.getByRole('region', { name: '隱私權說明內容' })

async function devLogin(page: Page, who: string, redirect = '/') {
  await open(page, `/api/auth/dev-login?line_user_id=${PEOPLE[who as PersonName].lineUserId}&name=${encodeURIComponent(displayName(who as PersonName))}&redirect=${encodeURIComponent(redirect)}`)
}

/** 第一次登入的人：同意隱私權說明，到第 2 步 */
async function agreePrivacy(page: Page) {
  await page.getByLabel('我已閱讀並同意隱私權說明').check()
  await page.getByRole('button', { name: '下一步' }).click()
  await expect(page.getByLabel('姓名', { exact: true })).toBeVisible()
}

// ── 規則 1：只用 LINE 登入 ──

When(re(`${P}在首頁按「登入」`), async ({ world }, who: string) => {
  const page = await world.use(who)
  await open(page, '/')
  await loginButton(page).click()
})

Then('網站上沒有帳號、密碼欄位', async ({ world }) => {
  const page = world.page
  await open(page, '/')
  await expect(page.locator('input[type="password"]')).toHaveCount(0)
  await expect(page.getByLabel(/帳號|密碼/)).toHaveCount(0)
})

Given(re(`${P}還沒登入，正在看「(.+)」的場地詳細頁`), async ({ world }, who: string, venue: string) => {
  const page = await world.use(who)
  await open(page, `/venues/${world.venueId(venue)}`)
})

When(re(`${P}按「登入」，在 LINE 登入頁按「取消」`), async ({ world }, who: string) => {
  const page = await world.use(who)
  await loginButton(page).click()
  await expect(page.getByRole('heading', { name: 'LINE 登入（測試替身）' })).toBeVisible()
  await page.getByRole('link', { name: '取消' }).click()
})

Then(re(`${P}回到「(.+)」的場地詳細頁`), async ({ world }, who: string, venue: string) => {
  const page = (await world.actor(who)).page
  await expect(page).toHaveURL(new RegExp(`/venues/${world.venueId(venue)}(\\?|$)`))
  await expect(page.getByRole('heading', { level: 1, name: venue })).toBeVisible()
})

// ── 規則 2：第一次登入 ──

Given(re(`${P}從來沒有登入過`), async ({ world }, who: string) => {
  const rows = check(await db.from('users').select('id').eq('line_user_id', PEOPLE[who as PersonName].lineUserId), '查帳號')
  expect(rows).toHaveLength(0)
  await world.use(who)
})

Then(re(`${P}看到隱私權說明，還沒填任何資料`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await expect(page).toHaveURL(/\/welcome/)
  await expect(privacy(page)).toBeVisible()
  await expect(page.getByLabel('姓名', { exact: true })).toHaveCount(0)
})

Given(re(`${P}第一次登入，正在看隱私權說明`), async ({ world }, who: string) => {
  const page = await world.use(who)
  await devLogin(page, who)
  await expect(privacy(page)).toBeVisible()
})

Given(re(`${P}第一次登入，已同意隱私權說明(?:，還沒填姓名電話)?`), async ({ world }, who: string) => {
  const page = await world.use(who)
  await devLogin(page, who)
  await agreePrivacy(page)
})

When(re(`${P}按「不同意」`), async ({ world }, who: string) => {
  await (await world.use(who)).getByRole('button', { name: '不同意' }).click()
})

// eslint-disable-next-line no-empty-pattern -- 這一步不用任何 fixture
Then(re(`不會建立${P}的帳號`), async ({}, who: string) => {
  const rows = check(await db.from('users').select('id').eq('line_user_id', PEOPLE[who as PersonName].lineUserId), '查帳號')
  expect(rows).toHaveLength(0)
})

Then(re(`${P}回到首頁，還是訪客`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await expect(page).toHaveURL(/\/$/)
  await expect(loginButton(page)).toBeVisible()
  const me = await world.api(who, 'GET', '/api/me')
  expect(me.body.state).toBe('guest')
})

When(re(`${P}填姓名「(.+)」、手機「(.*)」送出`), async ({ world }, who: string, name: string, phone: string) => {
  const page = await world.use(who)
  await page.getByLabel('姓名', { exact: true }).fill(name)
  await page.getByLabel('手機號碼').fill(phone)
  await page.locator('form button[type="submit"]').click()
})

// 主詞是剛剛在填資料的人（場景大綱的結果欄只寫「存下手機 ＿」）。
// 用 [0-9] 不用 \d+：Cucumber 會把 (\d+) 當成整數轉型，開頭的 0 就不見了
Then(re('存下手機「([0-9]{10})」'), async ({ world }, phone: string) => {
  const who = world.current!.name
  await expect.poll(async () => (await db.from('users').select('phone').eq('line_user_id', PEOPLE[who].lineUserId).maybeSingle()).data?.phone).toBe(phone)
})

When(re(`${P}關掉網頁，之後再用 LINE 登入`), async ({ world }, who: string) => {
  const a = await world.actor(who)
  // 關掉網頁：瀏覽器裡的 Cookie 還在（跟真的關掉分頁一樣），只是頁面沒了
  await a.page.close()
  a.page = await a.context.newPage()
  await devLogin(a.page, who)
})

Then(re(`${P}又從隱私權說明開始`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await expect(page).toHaveURL(/\/welcome/)
  await expect(privacy(page)).toBeVisible()
  await expect(page.getByLabel('我已閱讀並同意隱私權說明')).not.toBeChecked()
})

Then(re(`${P}還不能預約`), async ({ world }, who: string) => {
  const r = await world.api(who, 'POST', '/api/bookings', { venue_id: world.venueId('A 羽球場'), date: realDate('11/10', world.anchor), start_hour: 18, hours: 1 })
  expect(r.status).toBe(403)
  expect((r.body.data as { code?: string }).code).toBe('ONBOARDING_REQUIRED')
})

Then(re(`${P}不會看到隱私權說明和填資料的畫面`), async ({ world }, who: string) => {
  const page = (await world.actor(who)).page
  await expect(page).toHaveURL(/\/$/)
  // 頁首顯示名字（11/30 起名字不是按鈕，選單直接排在頂端列）
  await expect(page.getByRole('banner').getByLabel(new RegExp(`已登入：.*${displayName(who as PersonName)}`))).toBeVisible()
  await expect(privacy(page)).toHaveCount(0)
})

// ── 規則 3：登入後直接接著原本的動作 ──

Given(re(`${P}還沒登入，正在看首頁 ${D} ${H} 的場地卡片`), async ({ world }, who: string, date: string, hour: string) => {
  const page = await world.use(who)
  await open(page, '/')
  const day = realDate(date, world.anchor)
  await chooseSlot(page, { date: day, hour: Number(hour) })
  // 選完後卡片要等後端回應才會換成新的時段；等「預約」的連結帶著剛選的日期和時間再往下，
  // 不然下一步會按到還帶著舊時段的連結
  await expect(page.locator(`article a[href*="date=${day}&hour=${Number(hour)}&"]`).first()).toBeVisible()
})

When(re(`${P}按「(.+)」的「預約」，一路按到「登入並送出」`), async ({ world }, who: string, venue: string) => {
  const page = await world.use(who)
  await card(page, venue).getByRole('link', { name: '預約' }).click()
  await expect(page).toHaveURL(new RegExp(`/venues/${world.venueId(venue)}\\?`))
  // 網址先變、畫面後換：等場地詳細頁真的出來再按，不然會按到首頁還沒移除的卡片
  await expect(page.getByRole('heading', { level: 1, name: venue })).toBeVisible()
  await visibleAction(page, '預約').click()
  await expect(page).toHaveURL(new RegExp(`/venues/${world.venueId(venue)}/book\\?`))
  await visibleAction(page, '登入並送出').click()
  await expect(page.getByRole('heading', { name: 'LINE 登入（測試替身）' })).toBeVisible()
})

// LINE 的畫面沒辦法自動操作：照「登入」時要求的 redirect，改走開發用的登入入口（之後的流程跟真的登入一樣）
When(re(`${P}完成 LINE 登入和第一次登入`), async ({ world }, who: string) => {
  const a = await world.actor(who)
  const redirect = a.loginRedirects.at(-1)
  if (!redirect) throw new Error(`${who}沒有按過登入`)
  await devLogin(a.page, who, redirect)
  await agreePrivacy(a.page)
  await a.page.getByLabel('姓名', { exact: true }).fill('陳小美')
  await a.page.getByLabel('手機號碼').fill('0912345678')
  await a.page.locator('form button[type="submit"]').click()
})

Then(re(`${P}回到「(.+)」${D} 的選時段畫面，${H} 還是選好的`), async ({ world }, who: string, venue: string, date: string, hour: string) => {
  const page = (await world.actor(who)).page
  await expect(page).toHaveURL(new RegExp(`/venues/${world.venueId(venue)}/book\\?date=${realDate(date, world.anchor)}&hour=${Number(hour)}`))
  await expect(slotButton(page, Number(hour))).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('heading', { level: 1, name: '選時段' })).toBeVisible()
})

// ── 規則 4：停權、禁約的人登入後看到原因（12/21） ──
// 提示在顧客端版面頂端（app/components/AccountNotice.vue），登入後回到哪一頁都看得到

const accountNotice = (page: Page) => page.getByTestId('account-notice')

Then(re(`${P}看到停權原因「(.+)」`), async ({ world }, who: string, reason: string) => {
  const page = (await world.actor(who)).page
  await expect(accountNotice(page)).toContainText('帳號已被停權')
  await expect(accountNotice(page)).toContainText(`停權原因：${reason}`)
})

Then(re(`${P}可以看自己的預約`), async ({ world }, who: string) => {
  const page = await world.use(who)
  await open(page, '/my/bookings')
  await expect(page.getByRole('heading', { level: 1, name: '我的預約' })).toBeVisible()
  await expect(accountNotice(page)).toBeVisible()
})

// 跟按「送出預約」打同一支 API：後端擋下來，停權回 403 SUSPENDED、禁約回 403 BANNED（A2 規則 5 也用這句）
Then(re(`${P}不能新增預約`), async ({ world }, who: string) => {
  // 情境「今天」的 4 天後 18:00（A2 時間往後走過，不能寫死 11/10，不然先被「時段已經過去」擋下）
  const day = new Date(Date.parse(`${world.anchor}T00:00:00Z`) + 4 * 24 * 3600e3).toISOString().slice(0, 10)
  const r = await submitBooking(world, who, 'A 羽球場', day, '18', '1')
  expect(r.status, JSON.stringify(r.body)).toBe(403)
  expect(['SUSPENDED', 'BANNED']).toContain((r.body.data as { code?: string } | undefined)?.code)
})
