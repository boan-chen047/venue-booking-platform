// D5 公告（features/D5_公告.feature）：發布、修改、刪除、調整順序，首頁只顯示顯示期間內的前 3 則。
// 管理者的操作都在後台「公告」的畫面上做（表單、按鈕、確認視窗）；「發布了這些公告：」只是準備資料，直接打 API。
// 共用的句子在別的檔：王經理已登入、今天是 ＿（共用）；小美打開首頁（B1）；王經理看到「＿」（共用）；「＿」按鈕不能按（C2）。
// 公告是長久資料：測試發的都建在王經理（TEST 帳號）名下，每個情境開始前清掉（support/db.ts 的 cleanTestData）。
import { expect, type Page } from '@playwright/test'
import type { DataTable } from 'playwright-bdd'
import { Given, Then, When, type World } from './fixtures'
import { D, P, ensureMember } from './共用'
import { check, db } from './support/db'
import { realDate } from './support/dates'
import { open, waitHydrated } from './support/ui'

const re = (s: string) => new RegExp(`^${s}$`)

/** 管理者打開後台的公告頁，等畫面可以按 */
async function announcementsPage(world: World, admin: string): Promise<Page> {
  await ensureMember(world, admin)
  const page = await world.use(admin)
  await open(page, '/admin/announcements')
  await expect(page.getByRole('heading', { name: '公告', level: 1 })).toBeVisible()
  await waitHydrated(page)
  return page
}

/** 在表單上填好內容和顯示期間（end 是 null：不填結束日） */
async function fillForm(page: Page, world: World, title: string, start: string, end: string | null) {
  await page.getByLabel('內容', { exact: true }).fill(title)
  await page.getByLabel('開始日').fill(realDate(start, world.anchor))
  await page.getByLabel('結束日（必填）').fill(end ? realDate(end, world.anchor) : '')
}

/** 按下按鈕，等這個 API 回來成功 */
async function pressAndWait(page: Page, button: ReturnType<Page['getByRole']>, method: string, path: RegExp) {
  const done = page.waitForResponse(r => path.test(new URL(r.url()).pathname) && r.request().method() === method)
  await button.click()
  const res = await done
  expect(res.status(), await res.text()).toBe(200)
}

async function publish(world: World, admin: string, title: string, start: string, end: string) {
  const page = await announcementsPage(world, admin)
  await fillForm(page, world, title, start, end)
  await pressAndWait(page, page.getByRole('button', { name: '發布' }), 'POST', /^\/api\/admin\/announcements$/)
  await expect(page.getByTestId('announcement-item').filter({ hasText: title })).toBeVisible()
}

Given(re(`${P}發布公告「(.+)」，顯示期間 ${D} 到 ${D}`), async ({ world }, admin: string, title: string, start: string, end: string) => {
  await publish(world, admin, title, start, end)
})

// 只是準備資料：照表格的順序一則一則發布（新發布的排在最前面，所以首頁的順序跟表格相反）
Given(re(`${P}依序發布了這些公告：`), async ({ world }, admin: string, table: DataTable) => {
  await ensureMember(world, admin)
  for (const row of table.hashes()) {
    const r = await world.api(admin, 'POST', '/api/admin/announcements', {
      title: row['標題'], note: '', start_date: realDate(row['開始']!, world.anchor), end_date: realDate(row['結束']!, world.anchor),
    })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
  }
})

When(re(`${P}新增公告「(.+)」，顯示期間 ${D} 到 ${D}`), async ({ world }, admin: string, title: string, start: string, end: string) => {
  await fillForm(await announcementsPage(world, admin), world, title, start, end)
})

// ── 顯示期間到分（12/22）──
const T = '(\\d{2}:\\d{2})'

async function fillTimes(page: Page, start: string, end: string) {
  await page.getByLabel('開始時間').fill(start)
  await page.getByLabel('結束時間').fill(end)
}

When(re(`${P}發布公告「(.+)」，顯示期間 ${D} ${T} 到 ${D} ${T}`), async ({ world }, admin: string, title: string, start: string, from: string, end: string, to: string) => {
  const page = await announcementsPage(world, admin)
  await fillForm(page, world, title, start, end)
  await fillTimes(page, from, to)
  await pressAndWait(page, page.getByRole('button', { name: '發布' }), 'POST', /^\/api\/admin\/announcements$/)
})

When(re(`${P}新增公告「(.+)」，顯示期間 ${D} ${T} 到 ${D} ${T}`), async ({ world }, admin: string, title: string, start: string, from: string, end: string, to: string) => {
  const page = await announcementsPage(world, admin)
  await fillForm(page, world, title, start, end)
  await fillTimes(page, from, to)
})

Then(re(`「(.+)」的顯示期間是 ${D} ${T} 到 ${D} ${T}`), async ({ world }, title: string, start: string, from: string, end: string, to: string) => {
  const page = world.page
  const [s, e] = [realDate(start, world.anchor), realDate(end, world.anchor)]
  await expect(page.getByTestId('announcement-item').filter({ hasText: title }))
    .toContainText(`顯示期間 ${s.replaceAll('-', '/')} ${from}–${e.replaceAll('-', '/')} ${to}`)
  await page.getByRole('button', { name: `修改「${title}」` }).click()
  await expect(page.getByLabel('開始日')).toHaveValue(s)
  await expect(page.getByLabel('開始時間')).toHaveValue(from)
  await expect(page.getByLabel('結束日（必填）')).toHaveValue(e)
  await expect(page.getByLabel('結束時間')).toHaveValue(to)
})

When(re(`${P}新增公告「(.+)」，顯示期間從 ${D} 開始，沒填結束日`), async ({ world }, admin: string, title: string, start: string) => {
  const page = await announcementsPage(world, admin)
  await fillForm(page, world, title, start, null)
  // 碰過結束日欄位、沒有填
  await page.getByLabel('結束日（必填）').focus()
  await page.getByLabel('內容', { exact: true }).focus()
})

When(re(`${P}把公告「(.+)」改成「(.+)」`), async ({ world }, admin: string, from: string, to: string) => {
  // E3 的例子沒有先寫「王經理發布公告」：還沒有的話先直接寫進資料庫（不經過後台，不會多一筆操作紀錄），再到畫面上改
  const found = check(await db.from('announcements').select('id').eq('title', from).eq('created_by', world.userId(admin)), '查公告')
  if (!found.length) {
    const today = realDate(world.anchor, world.anchor)
    check(await db.from('announcements').insert({
      title: from, content: '', created_by: world.userId(admin),
      starts_at: `${today}T00:00:00+08:00`, ends_at: new Date(Date.parse(`${today}T00:00:00+08:00`) + 3 * 24 * 3600e3).toISOString(),
    }), '先建公告')
  }
  const page = await announcementsPage(world, admin)
  await page.getByRole('button', { name: `修改「${from}」` }).click()
  await expect(page.getByLabel('內容', { exact: true })).toHaveValue(from)
  await page.getByLabel('內容', { exact: true }).fill(to)
  await pressAndWait(page, page.getByRole('button', { name: '儲存' }), 'PATCH', /^\/api\/admin\/announcements\/\d+$/)
  await expect(page.getByTestId('announcement-item').filter({ hasText: to })).toBeVisible()
})

When(re(`${P}刪除公告「(.+)」`), async ({ world }, admin: string, title: string) => {
  const page = await announcementsPage(world, admin)
  await page.getByRole('button', { name: `刪除「${title}」` }).click()
  // 確認視窗開著時，後面的畫面對螢幕報讀軟體是藏起來的，所以等 API 回來、視窗關掉再看列表
  await pressAndWait(page, page.getByTestId('confirm-dialog').getByRole('button', { name: '確定刪除' }), 'DELETE', /^\/api\/admin\/announcements\/\d+$/)
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(page.getByTestId('announcement-item').filter({ hasText: title })).toHaveCount(0)
})

When(re(`${P}把公告「(.+)」往(前|後)移`), async ({ world }, admin: string, title: string, way: string) => {
  const page = await announcementsPage(world, admin)
  await pressAndWait(page, page.getByRole('button', { name: `把「${title}」往${way}移` }), 'POST', /^\/api\/admin\/announcements\/\d+\/move$/)
})

// ── 首頁 ──

/** 首頁跑馬燈上的公告，由前到後 */
async function ticker(world: World): Promise<string[]> {
  // 「小美打開首頁」已經等 Vue 接手；公告是伺服器先畫好的，沒有公告的話整條跑馬燈不會出現
  const region = world.page.getByRole('region', { name: '公告' })
  if (!await region.count()) return []
  return (await region.locator('.track span').allTextContents()).map(t => t.trim())
}

Then(re(`${P}(看得到|看不到)公告「(.+)」`), async ({ world }, _who: string, seen: string, title: string) => {
  await expect.poll(async () => (await ticker(world)).includes(title)).toBe(seen === '看得到')
})

Then(re('首頁的公告由前到後是((?:「[^」]+」)+)'), async ({ world }, list: string) => {
  const titles = [...list.matchAll(/「([^」]+)」/g)].map(m => m[1]!)
  // 正式資料庫裡可能有真的公告：只看這個情境發的，順序要對、而且是最前面的幾則
  expect((await ticker(world)).slice(0, titles.length)).toEqual(titles)
})

Then(re(`${P}的公告列表由前到後是((?:「[^」]+」)+)`), async ({ world }, admin: string, list: string) => {
  const titles = [...list.matchAll(/「([^」]+)」/g)].map(m => m[1]!)
  const page = await announcementsPage(world, admin)
  const items = page.getByRole('list', { name: '還沒結束的公告，照首頁的順序' }).getByRole('heading', { level: 3 })
  // 跟首頁一樣：正式資料庫裡可能有真的公告排在後面，只看最前面這幾則（12/23 SIT：真的發了兩則公告，這裡就失敗）
  await expect.poll(async () => (await items.allTextContents()).slice(0, titles.length).map(t => t.trim())).toEqual(titles)
})
