// E4 資料備份（features/E4_資料備份.feature）。
//
// 怎麼對日期：情境是「今天 11/06 的 00:00 備份 11/05」，但測試的資料都是「現在」建的。
// 所以情境裡「備份哪一天」一律換成真的今天：情境的 11/05 ＝ 真的今天、11/04 ＝ 真的昨天（backupDay）。
// 排程在開發模式可以指定備份哪一天（POST /api/cron/backup 帶 date），正式環境照日期備份前一天。
// 「小華在 11/04 已付款預約…之後沒有變動」：預約和付款的建立、最後更新時間都要在真的昨天，
// 但資料庫的觸發器會把 updated_at 改成現在（003），走 API 做不到，所以直接寫一筆已付款的預約和付款進資料庫。
//
// Google Drive：開發模式寫到記憶體裡的假 Drive（server/utils/drive.ts），不會真的上傳；
// 「Drive 回錯誤」「先放幾份舊備份檔」都透過 POST /api/dev/test-doubles 指定，那支也回傳假 Drive 上的檔案。
// 備份紀錄（drive_exports）在開發模式記成測試的（is_test，migration 022），不會蓋到正式的紀錄。
import { expect } from '@playwright/test'
import { Given, Then, When, type World } from './fixtures'
import { D, H, P, ensureMember, payLatest, startPayment, submitBooking } from './共用'
import { PEOPLE, check, db, type PersonName } from './support/db'
import { realDate, taipeiTime } from './support/dates'
import { open } from './support/ui'
import { todayTaipei } from '../../shared/utils/slot'

const re = (s: string) => new RegExp(`^${s}$`)

interface FakeFile { kind: 'daily' | 'monthly', period: string, name: string, csv: string, folder: string }

/** 每個情境自己的記錄：最近一次每日備份是哪一天、直接寫進資料庫的預約 */
const state = new WeakMap<World, { lastDaily?: string, beforeCatchUp?: string | null, inserted: Map<string, number> }>()
const my = (world: World) => {
  let s = state.get(world)
  if (!s) state.set(world, s = { inserted: new Map() })
  return s
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 24 * 3600e3).toISOString().slice(0, 10)
}

/** 情境裡的日期 → 測試裡「備份的那一天」：情境的 11/05（今天的前一天）是真的今天，見檔案開頭 */
const backupDay = (world: World, text: string) => addDays(realDate(text, world.anchor), 1)

/** 上個月（YYYY-MM） */
function previousMonth(): string {
  const [y, m] = todayTaipei().split('-').map(Number) as [number, number]
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/** 設定假 Drive（body 是 test-doubles 的 drive 欄位）；回傳假 Drive 上的檔案 */
async function fakeDrive(world: World, drive?: Record<string, unknown>): Promise<FakeFile[]> {
  const r = await fetch(`${world.baseURL}/api/dev/test-doubles`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(drive ? { drive } : {}),
  })
  expect(r.status, await r.clone().text()).toBe(200)
  return ((await r.json()) as { drive: FakeFile[] }).drive
}

/** 呼叫排程（開發模式不用密鑰） */
async function runCron(world: World, body: Record<string, unknown>) {
  const r = await fetch(`${world.baseURL}/api/cron/backup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  expect(r.status, await r.clone().text()).toBe(200)
}

async function runDaily(world: World, day: string) {
  my(world).lastDaily = day
  await runCron(world, { which: 'daily', date: day })
}

/** 某一天的備份檔，一列一列拆好（第一列是標題） */
async function dailyRows(world: World, day: string): Promise<{ text: string, rows: string[][] }> {
  const file = (await fakeDrive(world)).find(f => f.kind === 'daily' && f.period === day)
  if (!file) throw new Error(`假 Drive 上沒有 ${day} 的備份檔`)
  const text = file.csv.replace(/^\uFEFF/, '')
  // 這些情境的資料沒有逗號、引號，直接用逗號切
  return { text, rows: text.trim().split('\r\n').map(line => line.split(',')) }
}

/** 備份紀錄（測試的那一邊） */
async function exportRecords(kind: 'daily' | 'monthly', period: string) {
  return check(await db.from('drive_exports').select('id, status, error').eq('is_test', true).eq('period_type', kind).eq('period', period), '查備份紀錄')
}

// ─────────────── 準備資料 ───────────────

Given(re(`${P}在 ${D} 已付款預約「(.+)」${D} ${H} 共 (\\d) 小時(，之後沒有變動)?`), async ({ world }, who: string, on: string, venue: string, date: string, hour: string, hours: string, _unchanged?: string) => {
  const day = backupDay(world, on)
  if (day === todayTaipei()) {
    // 就是備份的那一天：照一般的流程訂、付款
    await ensureMember(world, who)
    const r = await submitBooking(world, who, venue, date, hour, hours)
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    await startPayment(world, who)
    await payLatest(world, who)
    return
  }
  // 更早的日子：直接寫進資料庫，建立、最後更新時間都在那天中午（見檔案開頭）
  await ensureMember(world, who)
  const at = taipeiTime(day, 12).toISOString()
  const v = check(await db.from('venues').select('price_per_hour').eq('id', world.venueId(venue)).single(), '查場地價格')
  const b = check(await db.from('bookings').insert({
    user_id: world.userId(who), venue_id: world.venueId(venue), date: realDate(date, world.anchor), start_hour: Number(hour), hours: Number(hours),
    price_per_hour: v.price_per_hour, amount: v.price_per_hour * Number(hours), status: 'paid', expires_at: at, paid_at: at, created_at: at, updated_at: at,
  }).select('id').single(), '寫已付款預約')
  check(await db.from('payments').insert({
    booking_id: b.id, merchant_trade_no: `E4${Date.now()}`, amount: v.price_per_hour * Number(hours), status: 'paid', paid_at: at,
    receipt_customer_name: who, created_at: at, updated_at: at,
  }), '寫付款')
  my(world).inserted.set(`${who} ${date} ${hour}`, b.id)
})

// C2 的「取消並退款」要先有已付款的預約，這裡一起準備：訂 3 天後 18:00，付款後馬上取消（還在可以取消的期限內）
Given(re(`${P}在 ${D} 取消並退款，退款帳戶是「([0-9]{3})」「([0-9]+)」`), async ({ world }, who: string, on: string, bank: string, account: string) => {
  expect(backupDay(world, on), '只做得到「今天」取消').toBe(todayTaipei())
  await ensureMember(world, who)
  const r = await submitBooking(world, who, 'A 羽球場', '11/09', '18', '1')
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  await startPayment(world, who)
  await payLatest(world, who)
  const c = await world.api(who, 'POST', `/api/bookings/${world.lastBooking(who as PersonName)}/cancel`, { bank_code: bank, account_no: account })
  expect(c.status, JSON.stringify(c.body)).toBe(200)
})

Given(re('Google Drive 只有寫每日備份時會回錯誤'), async ({ world }) => {
  await fakeDrive(world, { fail_daily: '測試：寫入失敗' })
})

Given(re('Google Drive 會回錯誤「(.+)」'), async ({ world }, message: string) => {
  await fakeDrive(world, { fail_all: message })
})

Given(re('Google Drive 恢復正常'), async ({ world }) => {
  await fakeDrive(world, { fail_all: null, fail_daily: null })
})

Given(re(`${D} 的每日備份失敗了`), async ({ world }, on: string) => {
  await fakeDrive(world, { fail_all: '測試：寫入失敗' })
  await runDaily(world, backupDay(world, on))
  await fakeDrive(world, { fail_all: null })
})

Given(re('Google Drive 上有一份 6 年前的備份檔、一份 4 年前的備份檔'), async ({ world }) => {
  const today = todayTaipei()
  for (const years of [6, 4]) await fakeDrive(world, { put: { kind: 'daily', period: `${Number(today.slice(0, 4)) - years}${today.slice(4)}` } })
})

// ─────────────── 執行 ───────────────

When('每日備份執行', async ({ world }) => {
  await runDaily(world, todayTaipei())
})

// 「每月 1 日的排程執行」在 E1（tests/steps/E1_排程.ts）：歸零未付款次數，也做月報表和刪舊檔（POST /api/cron/backup 帶 which: 'monthly'）

// 後台「排程紀錄」的「重新備份」。E3 的例子沒有先讓備份失敗，這裡先做出一筆失敗的
When(re(`${P}按 ${D} 備份的「重新備份」`), async ({ world }, who: string, on: string) => {
  const day = backupDay(world, on)
  if ((await exportRecords('daily', day))[0]?.status !== 'failed') {
    await fakeDrive(world, { fail_all: '測試：寫入失敗' })
    await runDaily(world, day)
    await fakeDrive(world, { fail_all: null })
  }
  await ensureMember(world, who)
  const page = await world.use(who)
  await open(page, `/admin/exports?month=${day.slice(0, 7)}`)
  const row = page.locator('tr', { hasText: day.slice(5).replace('-', '/') }).filter({ hasText: '每日備份' })
  const done = page.waitForResponse(r => /\/api\/admin\/exports\/\d+\/retry$/.test(r.url()))
  await row.getByRole('button', { name: '重新備份' }).click()
  expect((await done).status()).toBe(200)
})

// ─────────────── 檢查 ───────────────

Then(re('Google Drive 的「(\\d{4})/(\\d{2})」資料夾有「(\\d{4}-\\d{2}-\\d{2})」的備份檔，格式是 CSV'), async ({ world }, _y: string, _m: string, date: string) => {
  const day = backupDay(world, date)
  const file = (await fakeDrive(world)).find(f => f.kind === 'daily' && f.period === day)
  expect(file, `${day} 的備份檔`).toBeTruthy()
  expect(file!.folder).toBe(`${day.slice(0, 4)}/${day.slice(5, 7)}`)
  expect(file!.name).toBe(`${day}.csv`)
  expect(file!.csv.startsWith('\uFEFF類別,')).toBe(true)
})

Then(re('Google Drive 的「(\\d{4})/(\\d{2})」資料夾只有一份「(\\d{4}-\\d{2}-\\d{2})」的備份檔'), async ({ world }, _y: string, _m: string, date: string) => {
  const day = backupDay(world, date)
  expect((await fakeDrive(world)).filter(f => f.kind === 'daily' && f.period === day)).toHaveLength(1)
})

Then(re(`備份紀錄 ${D} 是「(成功|失敗)」(，只有一筆)?`), async ({ world }, on: string, result: string, _once?: string) => {
  // 「只有一筆」：唯一限制本來就保證，下面一律檢查剛好一筆
  const rows = await exportRecords('daily', backupDay(world, on))
  expect(rows).toHaveLength(1)
  expect(rows[0]!.status).toBe(result === '成功' ? 'success' : 'failed')
})

Then(re('備份紀錄的每日備份是「(成功|失敗)」'), async ({ world }, result: string) => {
  const day = my(world).lastDaily
  if (!day) throw new Error('這個情境還沒執行每日備份')
  const rows = await exportRecords('daily', day)
  expect(rows[0]?.status).toBe(result === '成功' ? 'success' : 'failed')
})

Then(re(`${D} 的備份檔有${P} ${D} ${H} 的預約和付款`), async ({ world }, on: string, who: string, _date: string, _hour: string) => {
  const id = String(world.lastBooking(who as PersonName))
  const { rows } = await dailyRows(world, backupDay(world, on))
  expect(rows.some(r => r[0] === '預約' && r[1] === id), '有這筆預約').toBe(true)
  expect(rows.some(r => r[0] === '付款' && r[2] === id), '有這筆付款').toBe(true)
})

Then(re(`${D} 的備份檔沒有${P} ${D} ${H} 的預約`), async ({ world }, on: string, who: string, date: string, hour: string) => {
  const id = my(world).inserted.get(`${who} ${date} ${hour}`)
  if (!id) throw new Error(`沒有準備${who} ${date} ${hour} 的預約`)
  const { rows } = await dailyRows(world, backupDay(world, on))
  expect(rows.filter(r => r[2] === String(id))).toHaveLength(0)
})

Then(re(`${D} 的備份檔找不到「([0-9]+)」，只有「(.+)」`), async ({ world }, on: string, full: string, masked: string) => {
  const { text } = await dailyRows(world, backupDay(world, on))
  expect(text).not.toContain(full)
  expect(text).toContain(masked)
})

Then(re(`${D} 的備份檔有${P}的會員編號和收據上的姓名「(.+)」`), async ({ world }, on: string, who: string, name: string) => {
  const { rows } = await dailyRows(world, backupDay(world, on))
  const payment = rows.find(r => r[0] === '付款' && r[2] === String(world.lastBooking(who as PersonName)))
  expect(payment, '這筆預約的付款').toBeTruthy()
  expect(payment![3]).toBe(String(world.userId(who)))
  expect(payment![4]).toBe(name)
})

Then(re(`${D} 的備份檔找不到${P}的電話`), async ({ world }, on: string, who: string) => {
  const { text } = await dailyRows(world, backupDay(world, on))
  expect(text).not.toContain(PEOPLE[who as PersonName].phone)
})

Then('Google Drive 上個月的資料夾有上個月的月報表', async ({ world }) => {
  const month = previousMonth()
  const file = (await fakeDrive(world)).find(f => f.kind === 'monthly' && f.period === month)
  expect(file, `${month} 的月報表`).toBeTruthy()
  expect(file!.folder).toBe(`${month.slice(0, 4)}/${month.slice(5, 7)}`)
  expect(file!.name).toBe(`月報表_${month}.csv`)
})

Then('月報表列出收款、已退款、淨收入和各場地使用率，數字跟後台「報表」選上個月時一樣', async ({ world }) => {
  const month = previousMonth()
  const file = (await fakeDrive(world)).find(f => f.kind === 'monthly' && f.period === month)!
  const rows = file.csv.replace(/^\uFEFF/, '').trim().split('\r\n').map(line => line.split(','))
  const value = (label: string) => Number(rows.find(r => r[0] === label)?.[1])
  const r = await world.api('王經理', 'GET', `/api/admin/reports?period=month&month=${month}`)
  expect(r.status).toBe(200)
  const report = r.body as unknown as { received: number, refunded: number, net: number, venues: { name: string, usage_pct: number }[] }
  expect(value('已收款')).toBe(report.received)
  expect(value('已退款')).toBe(report.refunded)
  expect(value('實收淨額')).toBe(report.net)
  for (const v of report.venues) expect(Number(rows.find(row => row[0] === v.name)?.[3]), `${v.name}的使用率`).toBe(v.usage_pct)
})

Then(re(`${P}在後台的「排程紀錄」看得到 ${D} 的備份失敗，原因是「(.+)」`), async ({ world }, who: string, on: string, reason: string) => {
  const day = backupDay(world, on)
  const page = await world.use(who)
  await open(page, `/admin/exports?month=${day.slice(0, 7)}`)
  const row = page.locator('tr', { hasText: day.slice(5).replace('-', '/') }).filter({ hasText: '每日備份' })
  await expect(row).toContainText('失敗')
  await expect(row).toContainText(reason)
})

Then('6 年前的備份檔被刪掉了', async ({ world }) => {
  const year = String(Number(todayTaipei().slice(0, 4)) - 6)
  expect((await fakeDrive(world)).filter(f => f.period.startsWith(year))).toHaveLength(0)
})

Then('4 年前的備份檔還在', async ({ world }) => {
  const year = String(Number(todayTaipei().slice(0, 4)) - 4)
  expect((await fakeDrive(world)).filter(f => f.period.startsWith(year))).toHaveLength(1)
})

// ─────────────── 補做（12/22，第 29 支 migration 的排程）───────────────

/** 每日備份那筆紀錄的最後更新時間：再備份一次會變 */
async function backedUpAt(day: string) {
  return check(await db.from('drive_exports').select('updated_at').eq('is_test', true).eq('period_type', 'daily').eq('period', day).maybeSingle(), '查備份時間')?.updated_at ?? null
}

Given(re(`${D} 還沒有備份紀錄`), async ({ world }, on: string) => {
  expect(await exportRecords('daily', backupDay(world, on))).toEqual([])
})

When('補做備份的排程執行', async ({ world }) => {
  const day = todayTaipei()
  my(world).beforeCatchUp = await backedUpAt(day)
  await runCron(world, { which: 'daily', date: day, catch_up: true })
})

Then(re(`${D} 沒有再備份一次`), async ({ world }, on: string) => {
  const before = my(world).beforeCatchUp
  expect(before).toBeTruthy()
  expect(await backedUpAt(backupDay(world, on))).toBe(before)
})
