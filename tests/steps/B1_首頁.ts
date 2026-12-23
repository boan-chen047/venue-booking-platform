// B1 首頁場地卡片與查空檔（features/B1_首頁場地卡片.feature）。卡片的檢查 B2-2 也會用到。
import { expect, type Locator, type Page } from '@playwright/test'
import { Then, When } from './fixtures'
import { D, H, P } from './共用'
import { realDate } from './support/dates'
import { dateOptions, distinctRanges, venueRange } from '../../shared/utils/slot'
import { check, db } from './support/db'
import { card, chooseSlot, open } from './support/ui'
import { failReads } from './P1_頁面'

const re = (s: string) => new RegExp(`^${s}$`)

When(re(`${P}打開首頁，選 ${D} ${H}(?:、場地類型「(.+)」)?(?:、可容納 (\\d+) 人以上)?(、只看空閒)?`), async ({ world }, who: string, date: string, hour: string, type?: string, capacity?: number, availableOnly?: string) => {
  const page = await world.use(who)
  await open(page, '/')
  await chooseSlot(page, {
    date: realDate(date, world.anchor), hour: Number(hour),
    type, capacity: capacity ? Number(capacity) : 0, availableOnly: !!availableOnly,
  })
})

Then(re('首頁的「我今天的場次」是 (\\d+) 場'), async ({ world }, n: string) => {
  const stat = world.page.locator('p', { has: world.page.getByText('我今天的場次', { exact: true }) })
  await expect(stat).toContainText(`${n} 場`)
})

When(re(`${P}登出`), async ({ world }, who: string) => {
  const page = await world.use(who)
  await page.getByRole('banner').getByRole('button', { name: '登出' }).click()
})

When(re(`${P}打開首頁`), async ({ world }, who: string) => {
  await open(await world.use(who), '/')
})

/** 卡片上能按的東西（預約、繼續付款） */
const actions = (c: Locator) => c.getByRole('link').or(c.getByRole('button'))

/**
 * 「A 羽球場」的卡片狀態是「保留中」，顯示「剩 15 分鐘」，沒有按鈕
 * 狀態後面可以接幾個用「，」分開的條件：每小時 $N／顯示「＿」／有「＿」按鈕／沒有按鈕／可以預約（有「預約」按鈕）
 */
Then(re('「(.+?)」的卡片狀態是「(.+?)」((?:，.+)?)'), async ({ world }, venue: string, status: string, rest: string) => {
  const c = card(world.page, venue)
  await expect(c.getByText(status, { exact: true })).toBeVisible()
  for (const clause of rest.split('，').filter(Boolean)) await checkCardClause(c, clause)
})

async function checkCardClause(c: Locator, clause: string) {
  let m: RegExpMatchArray | null
  if ((m = clause.match(/^每小時 (\$\d[\d,]*)$/))) await expect(c).toContainText(`${m[1]}／小時`)
  else if ((m = clause.match(/^顯示「(.+)」$/))) await expect(c.getByText(m[1]!)).toBeVisible()
  else if ((m = clause.match(/^有「(.+)」按鈕$/))) {
    await expect(actions(c)).toHaveCount(1)
    await expect(actions(c)).toHaveText(m[1]!)
  }
  else if (clause === '沒有按鈕') await expect(actions(c)).toHaveCount(0)
  else if (clause === '可以預約') {
    await expect(actions(c)).toHaveCount(1)
    await expect(actions(c)).toHaveText('預約')
  }
  else throw new Error(`卡片的檢查看不懂：${clause}`)
}

// 倒數歸零時卡片自己變回空閒（HoldCountdown 發出 expired），不是靠 3 秒一次的查詢，也不用重新整理
Then(re('不用重新整理，「(.+)」的卡片自己變回「(.+)」，有「(.+)」按鈕'), async ({ world }, venue: string, status: string, button: string) => {
  const page = world.page
  const url = page.url()
  let reloaded = false
  page.on('load', () => { reloaded = true })
  const c = card(page, venue)
  await expect(c.getByText(status, { exact: true })).toBeVisible({ timeout: 40_000 })
  await expect(actions(c)).toHaveText(button)
  expect(reloaded).toBe(false)
  expect(page.url()).toBe(url)
})

Then(re(`${P}看得到「(.+)」的卡片`), async ({ world }, who: string, venue: string) => {
  await expect(card((await world.actor(who)).page, venue)).toBeVisible()
})

Then(re(`${P}看不到「(.+)」的卡片`), async ({ world }, who: string, venue: string) => {
  const page = (await world.actor(who)).page
  // 先等場地列表出現，免得畫面還沒載完就說「看不到」
  await expect(page.locator('main article').first()).toBeVisible()
  await expect(card(page, venue)).toHaveCount(0)
})

/** 首頁選擇器的日期選單（手機要先打開篩選面板） */
async function dateSelect(page: Page): Promise<Locator> {
  const sheetButton = page.getByRole('button', { name: '篩選', exact: true })
  if (await sheetButton.isVisible()) {
    await sheetButton.click()
    return page.getByRole('dialog').getByLabel(/^日期/)
  }
  return page.locator('[aria-label="篩選場地"]').getByLabel(/^日期/)
}

Then(re(`日期最遠只能選到 ${D}，選不到 ${D}`), async ({ world }, last: string, after: string) => {
  const values = await (await dateSelect(world.page)).locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value))
  expect(values.at(-1)).toBe(realDate(last, world.anchor))
  expect(values).not.toContain(realDate(after, world.anchor))
  // 今天所有場地的最後一場都過了截止就不列今天，只剩 29 天。11/30 起各場地開放時間可以不同，
  // 用正式資料庫裡啟用場地的開放時間算（原本寫死 09:00～21:00，晚上 20:45 之後才不列今天）
  const venues = check(await db.from('venues').select('open_hour, close_hour').eq('is_active', true), '查場地開放時間')
  expect(values).toHaveLength(dateOptions(new Date(), distinctRanges(venues.map(venueRange))).length)
})

// ─────────────── 自動更新失敗（12/23） ───────────────

/** 篩選列下面的類型小標籤 */
const typeChips = (page: Page) => page.getByRole('group', { name: '依場地類型快速篩選' }).getByRole('button')
/** 小標籤的類型名稱。選中的那個後面有場地數「（5）」，會隨查詢結果變，不比 */
const chipTypes = async (page: Page) => (await typeChips(page).allTextContents()).map(t => t.trim().replace(/（\d+）$/, ''))
let chipsBefore: string[] = []

When('首頁自動更新時，伺服器讀不到場地', async ({ world }) => {
  await expect(card(world.page, 'A 羽球場')).toBeVisible() // 選的條件查完了再記
  chipsBefore = await chipTypes(world.page)
  expect(chipsBefore.length).toBeGreaterThan(2) // 「全部場地」和至少兩種類型
  await failReads(world.page, '/api/venues')
})

Then(re('場地類型的選項沒有變少，選的還是「(.+)」'), async ({ world }, type: string) => {
  expect(await chipTypes(world.page)).toEqual(chipsBefore)
  await expect(typeChips(world.page).filter({ hasText: type })).toHaveAttribute('aria-pressed', 'true')
})

// ─────────────── 被訂走的卡片：看其他時段（12/23） ───────────────

When(re(`${P}按「(.+)」的「看其他時段」`), async ({ world }, who: string, venue: string) => {
  const page = (await world.actor(who)).page
  await card(page, venue).getByRole('link', { name: '看其他時段' }).click()
})

Then(re(`${P}在「(.+)」${D} 的選時段畫面`), async ({ world }, who: string, venue: string, date: string) => {
  const page = (await world.actor(who)).page
  await expect(page).toHaveURL(new RegExp(`/venues/${world.venueId(venue)}/book[?]date=${realDate(date, world.anchor)}`))
  await expect(page.getByRole('heading', { level: 1, name: '選時段' })).toBeVisible()
  // 站內換頁後 Nuxt 會把畫面捲回最上面；手機的首頁捲得比較下面，沒等它捲完就點時段會點空（真人不會這麼快）
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
})
