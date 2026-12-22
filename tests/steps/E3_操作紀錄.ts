// E3 操作紀錄（features/E3_操作紀錄.feature）
// 「最新一筆」「沒有新增任何一筆」只看這個情境開始之後的紀錄（World.auditBaseline），
// 而且只看王經理（TEST 帳號）的：測試跑在正式資料庫，別的管理者同時操作的紀錄不算進來。
// 檢查用後台的操作紀錄 API（跟畫面看到的同一份：中文類型、對象名稱），再對照資料庫。
import { expect } from '@playwright/test'
import type { DataTable } from 'playwright-bdd'
import { Then, When, type World } from './fixtures'
import { P, ensureMember } from './共用'
import { check, db, displayName } from './support/db'
import { open, waitHydrated } from './support/ui'
import { auditActionText } from '../../shared/utils/auditText'
import { maskName } from '../../shared/utils/mask'
import { todayTaipei } from '../../shared/utils/slot'
import type { AdminAuditLogs } from '../../shared/types/admin'

const re = (s: string) => new RegExp(`^${s}$`)
type AuditItem = AdminAuditLogs['items'][number]

/** 王經理在這個情境開始之後的操作紀錄，新的在前面 */
async function newLogs(world: World): Promise<AuditItem[]> {
  await ensureMember(world, '王經理')
  const r = await world.api('王經理', 'GET', `/api/admin/audit-logs?admin_id=${world.userId('王經理')}`)
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  return (r.body as unknown as AdminAuditLogs).items.filter(i => i.id > world.auditBaseline)
}

async function latest(world: World): Promise<AuditItem> {
  const logs = await newLogs(world)
  expect(logs.length, '這個情境沒有新增任何操作紀錄').toBeGreaterThan(0)
  return logs[0]!
}

/** 修改前／後的值裡有沒有這段文字（「300」「球場整修」）；「空的」是 null */
function holds(values: Record<string, unknown> | null, text: string): boolean {
  if (text === '空的' || text === '') return values === null
  return values !== null && Object.values(values).some(v => String(v).includes(text))
}

Then('操作紀錄最新一筆是：', async ({ world }, table: DataTable) => {
  const row = table.hashes()[0]!
  const log = await latest(world)
  expect(log.admin).toBe(displayName(row['操作人'] as '王經理'))
  expect(auditActionText(log.action)).toBe(row['操作類型'])
  expect(log.target).toBe(row['對象'])
  expect(holds(log.before, row['修改前']!), `修改前：${JSON.stringify(log.before)}`).toBe(true)
  expect(holds(log.after, row['修改後']!), `修改後：${JSON.stringify(log.after)}`).toBe(true)
})

Then('這筆紀錄有操作時間', async ({ world }) => {
  const log = await latest(world)
  // 剛剛才做的：時間在這幾分鐘內（資料庫的時鐘跟本機可能差一點，放寬一點）
  expect(Math.abs(Date.now() - Date.parse(log.created_at))).toBeLessThan(10 * 60e3)
})

Then(re('操作紀錄最新一筆是「([^」]+)」'), async ({ world }, action: string) => {
  expect(auditActionText((await latest(world)).action)).toBe(action)
})

// 公告（D5）：發布的修改前是空的、刪除的修改後是空的
Then(re('操作紀錄最新一筆是「([^」]+)」，修改前(?:是空的|有「([^」]+)」)，修改後(?:是空的|有「([^」]+)」)'), async ({ world }, action: string, before?: string, after?: string) => {
  const log = await latest(world)
  expect(auditActionText(log.action)).toBe(action)
  expect(holds(log.before, before ?? '空的'), `修改前：${JSON.stringify(log.before)}`).toBe(true)
  expect(holds(log.after, after ?? '空的'), `修改後：${JSON.stringify(log.after)}`).toBe(true)
})

// 停權（D4）：對象是那位會員（後台顯示遮罩後的姓名，跟會員列表一樣）
Then(re(`操作紀錄最新一筆是「(.+)」，對象是${P}，修改後有「(.+)」`), async ({ world }, action: string, who: string, text: string) => {
  const log = await latest(world)
  expect(auditActionText(log.action)).toBe(action)
  expect(log.target).toBe(maskName(who))
  expect(holds(log.after, text), `修改後：${JSON.stringify(log.after)}`).toBe(true)
})

Then('操作紀錄沒有新增任何一筆', async ({ world }) => {
  expect(await newLogs(world)).toHaveLength(0)
  // 再直接查資料庫一次：系統自動做的（逾時、禁約）不管寫成誰，對象是這個情境的人或場地的都不該有。
  // 不查全部：測試跑在正式資料庫，真的管理者同時在後台操作也會寫紀錄
  const people = [...world.users.values()]
  const places = [...world.venues.values()]
  const rows = check(await db.from('audit_logs').select('id, action, admin_id, target_type, target_id').gt('id', world.auditBaseline), '查操作紀錄')
  const mine = rows.filter(r => r.admin_id === world.userId('王經理')
    || (r.target_type === 'user' && people.includes(r.target_id ?? -1))
    || (r.target_type === 'venue' && places.includes(r.target_id ?? -1)))
  expect(mine).toHaveLength(0)
})

When(re(`${P}打開後台的「報表」，選這個月`), async ({ world }, who: string) => {
  await ensureMember(world, who)
  const page = await world.use(who)
  // 報表沒帶參數就是這個月（app/pages/admin/reports.vue）
  await open(page, '/admin/reports')
  await expect(page.getByLabel('月', { exact: true })).toHaveValue(todayTaipei().slice(5, 7))
})

When('有人直接對資料庫下指令，修改這筆操作紀錄', async ({ world }) => {
  const log = await latest(world)
  const row = check(await db.from('audit_logs').select('id, after').eq('id', log.id).single(), '查操作紀錄')
  world.tampered = { id: row.id, after: row.after }
  // 用後端金鑰（可以繞過 RLS）直接改，擋下來的是資料庫的觸發器（migration 003）
  const r = await db.from('audit_logs').update({ after: { price_per_hour: 1 } }).eq('id', row.id)
  expect(r.error, '資料庫應該擋下修改').not.toBeNull()
})

Then('資料庫擋下，這筆操作紀錄沒有改變', async ({ world }) => {
  if (!world.tampered) throw new Error('還沒有人改操作紀錄')
  const row = check(await db.from('audit_logs').select('after').eq('id', world.tampered.id).single(), '查操作紀錄')
  expect(row.after).toEqual(world.tampered.after)
})

Then('畫面上沒有任何新增、修改或刪除的按鈕', async ({ world }) => {
  const main = world.page.getByRole('main')
  // 等頁面的內容出來再檢查（報表頁沒有表格，所以等標題、等接手完成；D2 12/16）
  await expect(main.getByRole('heading', { level: 1 })).toBeVisible()
  await waitHydrated(world.page)
  await expect(main.getByRole('button', { name: /新增|修改|刪除|儲存|編輯/ })).toHaveCount(0)
  await expect(main.getByRole('link', { name: /新增|修改|刪除|編輯/ })).toHaveCount(0)
})
