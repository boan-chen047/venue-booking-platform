// B4 付／退款（features/B4_付退款.feature）
// 準備資料用 B3、C2 的步驟（直接寫進資料庫的預約、退款失敗的預約）；前往綠界後的檢查用 B2 的「被帶到綠界付款頁」。
import { expect, type Page } from '@playwright/test'
import { Then, When, type World } from './fixtures'
import { D, H, P } from './共用'
import { realDate } from './support/dates'
import { hourText, open, waitHydrated } from './support/ui'

const re = (s: string) => new RegExp(`^${s}$`)
const GROUP = '(付款|退款)'

const tab = (page: Page, group: string) => page.getByRole('tab', { name: new RegExp(`^${group}`) })
const items = (page: Page) => page.getByRole('main').getByRole('listitem')

/** 切到某一區，等那一區出來 */
async function showGroup(page: Page, group: string) {
  await expect(page.getByRole('heading', { level: 1, name: '付／退款' })).toBeVisible()
  const t = tab(page, group)
  if ((await t.getAttribute('aria-selected')) !== 'true') {
    await waitHydrated(page)
    await t.click()
  }
  await expect(t).toHaveAttribute('aria-selected', 'true')
}

/** 畫面上一筆預約：「11 月」「10」＋場地＋「18:00–19:00」 */
function matchItem(world: World, venue: string, date: string, hour: number, hours: number): RegExp {
  const [, m, d] = realDate(date, world.anchor).split('-').map(Number)
  return new RegExp(`${m} 月\\s*${d}\\s*週.[\\s\\S]*${venue}[\\s\\S]*${hourText(hour)}–${hourText(hour + hours)}`)
}

When(re(`${P}打開付／退款`), async ({ world }, who: string) => {
  const page = await world.use(who)
  await open(page, '/my/payments')
  await expect(page.getByRole('heading', { level: 1, name: '付／退款' })).toBeVisible()
  await waitHydrated(page)
})

Then(re(`${P}在付／退款的「${GROUP}」`), async ({ world }, who: string, group: string) => {
  const page = (await world.actor(who)).page
  await expect(page).toHaveURL(/\/my\/payments(\?|$)/)
  await expect(page.getByRole('heading', { level: 1, name: '付／退款' })).toBeVisible()
  await expect(tab(page, group)).toHaveAttribute('aria-selected', 'true')
})

Then(re(`「${GROUP}」沒有任何預約`), async ({ world }, group: string) => {
  const page = world.page
  await showGroup(page, group)
  await expect(page.getByText(group === '付款' ? '沒有要付款的預約' : '沒有退款的預約')).toBeVisible()
  await expect(items(page)).toHaveCount(0)
})

Then(
  re(`「${GROUP}」有「(.+)」${D} ${H} 共 (\\d) 小時，狀態是「(.+)」，按鈕是「(.+)」`),
  async ({ world }, group: string, venue: string, date: string, hour: string, hours: string, status: string, action: string) => {
    const page = world.page
    await showGroup(page, group)
    const item = items(page).filter({ hasText: matchItem(world, venue, date, Number(hour), Number(hours)) })
    await expect(item).toHaveCount(1)
    await expect(item.getByText(status, { exact: true })).toBeVisible()
    // 「前往付款」是按鈕，其他是連到原本頁面的連結
    await expect(item.getByRole(action === '前往付款' ? 'button' : 'link', { name: action, exact: true })).toBeVisible()
    world.item = item
  },
)

When(re(`${P}按這筆預約的「(.+)」`), async ({ world }, who: string, action: string) => {
  const a = await world.actor(who)
  if (!world.item) throw new Error('前面要先有「「＿」有「＿」…，按鈕是「＿」」的步驟，才知道「這筆預約」是哪一筆')
  await waitHydrated(a.page)
  if (action === '前往付款') world.lastPayer = a.name
  await world.item.getByRole(action === '前往付款' ? 'button' : 'link', { name: action, exact: true }).click()
})

Then(re(`${P}看到標題「(.+)」`), async ({ world }, who: string, title: string) => {
  const page = (await world.actor(who)).page
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
})
