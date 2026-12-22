// D3 退款記錄（features/D3_退款記錄.feature）
// 共用的句子在別的檔：打開後台的「＿」（P1）；把「狀態」篩選成（B3）；看到「＿」（共用）；畫面上沒有「＿」按鈕（B2）；
// 取消並退款、退款因為帳號有誤而失敗、有一張今天開的退款收據、退款由舊到新（C2）；
// 銀行現在查得到、退款狀態是（E1）；綠界送來付款成功的通知（C1）。
//
// 後台列表上的姓名是遮罩後的，小明、小華都是「小＊」，所以「第一筆、第二筆」除了姓名也看狀況標籤和說明。
// 測試跑在正式資料庫，「要處理」和退款列表只看這個情境的人（遮罩後的姓名）那幾列，不受其他資料影響。
import { expect, type Page } from '@playwright/test'
import { Given, Then, When, type World } from './fixtures'
import { D, H, P, ensureMember, payLatest, startPayment, submitBooking } from './共用'
import { bankNoAnswer, latestRefund, stuckRefund } from './E1_排程'
import { check, db, displayName, isPerson, type PersonName } from './support/db'
import { realDate } from './support/dates'
import { open, waitHydrated } from './support/ui'
import { maskName } from '../../shared/utils/mask'

const re = (s: string) => new RegExp(`^${s}$`)

/** 列表上的顧客姓名：遮罩後的（小明 → 小＊） */
const masked = (who: string) => maskName(isPerson(who) ? displayName(who) : who)

/** 退款記錄頁目前分頁的表格裡，這個人的列 */
function rowsOf(page: Page, who: string) {
  return page.getByRole('table').locator('tbody tr').filter({ hasText: masked(who) })
}

/** 王經理的分頁，確認已經在退款記錄頁、資料讀好了 */
async function refundsPage(world: World): Promise<Page> {
  const page = await world.use('王經理')
  await expect(page).toHaveURL(/\/admin\/refunds/)
  await expect(page.getByRole('heading', { level: 1, name: '退款記錄' })).toBeVisible()
  await waitHydrated(page)
  return page
}

// ─────────────── 準備資料 ───────────────

// 付款晚到、預約沒成立：顧客先取消了待付款，之後才收到綠界的付款通知 → 待退款（C1-2「自己取消待付款之後才付款成功」同一條路）
Given(re(`${P}的付款晚到，預約「(.+)」${D} ${H} 沒有成立，還沒填退款帳戶`), async ({ world }, who: string, venue: string, date: string, hour: string) => {
  await ensureMember(world, who)
  expect((await submitBooking(world, who, venue, date, hour, '1')).status).toBe(201)
  await startPayment(world, who)
  const r = await world.api(who, 'POST', `/api/bookings/${world.lastBooking(who as PersonName)}/cancel`, {})
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  await payLatest(world, who)
  const b = check(await db.from('bookings').select('status').eq('id', world.lastBooking(who as PersonName)).single(), '查預約')
  expect(b.status).toBe('refund_pending')
})

// 退款失敗後，顧客在「付／退款」改了帳戶重新申請（跟按「重新申請退款」同一支 API）
Given(re(`${P}改了退款帳戶，退款成功`), async ({ world }, who: string) => {
  const r = await world.api(who, 'POST', `/api/bookings/${world.lastBooking(who as PersonName)}/refunds`, { bank_code: '012', account_no: '123456789012' })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  expect((await latestRefund(world, who)).status).toBe('succeeded')
})

// 規則 4 的前提：預約和場次固定用「A 羽球場」11/10 18:00（同一個情境後面會確認這個時段沒有被保留）
Given(re(`${P}有一筆退款「確認中」已經 ([0-9]+) 分鐘，銀行一直沒有回覆`), async ({ world }, who: string, min: string) => {
  await stuckRefund(world, who, 'A 羽球場', '11/10', '18', '確認中', Number(min))
  await bankNoAnswer(world)
})

// ─────────────── 畫面上的操作 ───────────────

When(re(`${P}切到「(要處理|全部記錄)」`), async ({ world }, who: string, tab: string) => {
  const page = await world.use(who)
  await waitHydrated(page)
  await page.getByRole('tablist', { name: '退款記錄分頁' }).getByRole('tab', { name: new RegExp(`^${tab}`) }).click()
  await expect(page.getByRole('tab', { name: new RegExp(`^${tab}`) })).toHaveAttribute('aria-selected', 'true')
})

/** 「全部記錄」選年、月、日：照 PeriodPicker 的順序一格一格選，每選一格網址就換一次 */
async function pickDate(page: Page, date: string) {
  const [y, m, d] = date.split('-') as [string, string, string]
  await waitHydrated(page)
  await page.getByRole('combobox', { name: '年' }).selectOption(y)
  await expect(page).toHaveURL(new RegExp(`y=${y}`))
  await page.getByRole('combobox', { name: '月' }).selectOption(m)
  await expect(page).toHaveURL(new RegExp(`m=${m}`))
  await page.getByRole('combobox', { name: '日' }).selectOption(d)
  await expect(page).toHaveURL(new RegExp(`d=${d}`))
}

When(re(`${P}在退款記錄的「全部記錄」選 ${D}(?:，打這筆退款的(退款收據|原付款收據)編號搜尋)?`), async ({ world }, who: string, date: string, kind?: string) => {
  const page = await world.use(who)
  await open(page, '/admin/refunds?tab=all')
  await pickDate(page, realDate(date, world.anchor))
  if (!kind) return
  const f = check(await db.from('refunds').select('refund_receipt_no, payment:payments(receipt_no)')
    .eq('booking_id', world.lastBooking(world.lastPayer!)).order('id', { ascending: false }).limit(1).single(), '查收據編號')
  const no = kind === '退款收據' ? f.refund_receipt_no : f.payment?.receipt_no
  expect(no, `${kind}編號`).toBeTruthy()
  await page.getByRole('searchbox', { name: '收據編號或姓名' }).fill(no!)
  await page.getByRole('button', { name: '搜尋' }).click()
  await expect(page).toHaveURL(new RegExp(`q=${no}`))
})

When(re(`${P}按這筆退款的「重新查詢」`), async ({ world }, who: string) => {
  const page = await world.use(who)
  await open(page, '/admin/refunds')
  await waitHydrated(page)
  await page.locator('tr.alert').getByRole('button', { name: '重新查詢' }).click()
  // 查完會出現結果的說明（成功、還沒回覆、失敗都有）
  await expect(page.getByRole('status').filter({ hasText: /銀行|沒辦法/ })).toBeVisible()
})

// ─────────────── 全部記錄 ───────────────

Then(re(`退款記錄有一筆「${P}」\\$(\\d+)，狀態是「(.+)」`), async ({ world }, who: string, amount: string, status: string) => {
  const page = await refundsPage(world)
  const row = rowsOf(page, who)
  await expect(row).toHaveCount(1)
  // 欄位：時間、退款收據、顧客、原付款收據、退回帳戶、金額、狀態
  const cells = row.getByRole('cell')
  await expect(cells.nth(5)).toHaveText(`$${amount}`)
  await expect(cells.nth(6)).toContainText(status)
})

Then(re('這筆退款列出退款收據編號、原付款收據編號，退回「(.+)」'), async ({ world }, account: string) => {
  const page = await refundsPage(world)
  const f = check(await db.from('refunds').select('refund_receipt_no, payment:payments(receipt_no)')
    .eq('booking_id', world.lastBooking(world.lastPayer!)).order('id', { ascending: false }).limit(1).single(), '查收據編號')
  const cells = rowsOf(page, world.lastPayer!).getByRole('cell')
  await expect(cells.nth(1)).toHaveText(f.refund_receipt_no!)
  await expect(cells.nth(3)).toHaveText(f.payment!.receipt_no!)
  await expect(cells.nth(4)).toHaveText(account)
})

Then(re(`退款記錄只有一筆：「${P}」\\$(\\d+)，狀態是「(.+)」，原因是「(.+)」`), async ({ world }, who: string, amount: string, status: string, reason: string) => {
  const page = await refundsPage(world)
  await expect(page).toHaveURL(/status=/)
  const row = rowsOf(page, who)
  await expect(row).toHaveCount(1)
  const cells = row.getByRole('cell')
  await expect(cells.nth(5)).toHaveText(`$${amount}`)
  await expect(cells.nth(6)).toContainText(status)
  await expect(cells.nth(6)).toContainText(reason)
  // 篩選後列出的每一筆都是這個狀態
  await expect(page.getByRole('table').locator('tbody tr').filter({ hasNotText: status })).toHaveCount(0)
})

Then(re(`退款記錄裡沒有${P}的退款`), async ({ world }, who: string) => {
  const page = await refundsPage(world)
  await expect(page.getByText('沒有符合條件的退款').or(page.getByRole('table'))).toBeVisible()
  await expect(rowsOf(page, who)).toHaveCount(0)
})

// ─────────────── 要處理 ───────────────

/** 「要處理」表格裡這個情境的人的列（由舊到新） */
async function todoRows(world: World) {
  const page = await refundsPage(world)
  await expect(page.getByRole('tab', { name: /^要處理/ })).toHaveAttribute('aria-selected', 'true')
  const names = [...new Set([...world.actors.keys()].filter(isPerson).filter(n => n !== '王經理').map(masked))]
  const rows = page.locator('tbody tr').filter({ hasText: new RegExp(names.join('|')) })
  return { page, rows }
}

Then(re('「要處理」分頁顯示 (\\d+) 筆'), async ({ world }, n: string) => {
  const { page, rows } = await todoRows(world)
  await expect(rows).toHaveCount(Number(n))
  // 分頁上的筆數跟表格的列數一樣（正式資料庫沒有別的要處理時，就是這個數字）
  const total = await page.locator('tbody tr').count()
  await expect(page.getByRole('tab', { name: /^要處理/ })).toHaveText(`要處理（${total}）`)
})

Then(re(`第(一|二)筆是「${P}」\\$(\\d+)「(.+?)」(?:，註明「(.+)」)?`), async ({ world }, nth: string, who: string, amount: string, label: string, note?: string) => {
  const { rows } = await todoRows(world)
  const row = rows.nth(nth === '一' ? 0 : 1)
  await expect(row).toContainText(masked(who))
  await expect(row).toContainText(`$${amount}`)
  await expect(row).toContainText(label)
  if (note) await expect(row).toContainText(note)
})

Then(re(`「要處理」有一筆「${P}」\\$(\\d+)「(.+)」標成紅色，註明資料庫是 \\$(\\d+)`), async ({ world }, who: string, amount: string, label: string, expected: string) => {
  const { rows } = await todoRows(world)
  const row = rows.filter({ hasText: label })
  await expect(row).toHaveCount(1)
  await expect(row).toHaveClass(/alert/)
  await expect(row).toContainText(masked(who))
  await expect(row).toContainText(`$${amount}`)
  await expect(row).toContainText(`資料庫是 $${expected}`)
})

Then(re('這筆沒有「(.+)」按鈕'), async ({ world }, name: string) => {
  const page = await refundsPage(world)
  await expect(page.getByRole('button', { name })).toHaveCount(0)
})

Then(re(`${P}這筆退款標成紅色，註明「(.+)」`), async ({ world }, who: string, note: string) => {
  const { rows } = await todoRows(world)
  const row = rows.filter({ hasText: masked(who) })
  await expect(row).toHaveCount(1)
  await expect(row).toHaveClass(/alert/)
  await expect(row).toContainText(note)
})

Then(re('這筆退款(有|沒有)「(.+)」按鈕'), async ({ world }, has: string, name: string) => {
  const page = await refundsPage(world)
  // 兩個分頁都看：失敗的退款在「要處理」，也在「全部記錄」
  for (const tab of ['要處理', '全部記錄']) {
    await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click()
    await expect(page.getByRole('tab', { name: new RegExp(`^${tab}`) })).toHaveAttribute('aria-selected', 'true')
    const row = rowsOf(page, world.lastPayer!)
    await expect(row.first()).toBeVisible()
    await expect(row.getByRole('button', { name, exact: true })).toHaveCount(has === '有' ? 1 : 0)
  }
})

// ─────────────── 規則 2：帳號只顯示遮罩 ───────────────

const visited = new WeakMap<World, { name: string, text: string }[]>()

When(re(`${P}依序打開後台的「退款記錄」「預約總覽」「會員管理」裡${P}的資料`), async ({ world }, who: string, customer: string) => {
  const page = await world.use(who)
  const date = check(await db.from('bookings').select('date').eq('id', world.lastBooking(customer as PersonName)).single(), '查預約日期').date
  const pages: [string, string][] = [
    ['退款記錄・要處理', '/admin/refunds'],
    ['退款記錄・全部記錄', '/admin/refunds?tab=all'],
    ['預約總覽', `/admin?date=${date}`],
    ['會員管理', `/admin/users?id=${world.userId(customer)}`],
  ]
  const texts: { name: string, text: string }[] = []
  for (const [name, url] of pages) {
    await open(page, url)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await waitHydrated(page)
    // 確定真的打開了那位會員的資料，不是空的面板
    if (name === '會員管理') await expect(page.getByText('預約次數')).toBeVisible()
    texts.push({ name, text: await page.locator('body').innerText() })
  }
  visited.set(world, texts)
})

Then(re('這幾頁都找不到「([0-9]+)」，只看得到「(.+)」'), async ({ world }, full: string, shown: string) => {
  // 用 [0-9]+ 不用 \\d+：(\\d+) 會被轉成數字
  const texts = visited.get(world)
  expect(texts, '要先打開那幾頁').toBeTruthy()
  for (const t of texts!) expect(t.text, t.name).not.toContain(full)
  // 退款記錄的「全部記錄」列出退回的帳號，只有遮罩後的
  expect(texts!.find(t => t.name === '退款記錄・全部記錄')!.text).toContain(shown)
})
