// E2 前一天 LINE 提醒（features/E2_前一天LINE提醒.feature）。
//
// 不會真的傳 LINE：開發模式的推播都記在測試替身裡（server/utils/testDoubles.ts），從 /api/dev/test-doubles 讀出來檢查。
// 「21:00 的提醒排程執行」直接呼叫排程 API；開發模式只推測試帳號，不會動到真的顧客。
// 執行過之後就當成過了 21:00（付款成功要立刻推），不看真的時間，所以白天也能測。
import { expect } from '@playwright/test'
import type { DataTable } from 'playwright-bdd'
import { Given, Then, When, type World } from './fixtures'
import { sendLineEvent } from './A1_登入'
import { D, H, P, ensureMember, payLatest, startPayment, submitBooking, testDoubles } from './共用'
import { PEOPLE, check, db, type PersonName } from './support/db'
import { realDate } from './support/dates'
import { open } from './support/ui'
import { formatSlotDate } from '../../shared/utils/slot'

const re = (s: string) => new RegExp(`^${s}$`)
const lineId = (who: string) => PEOPLE[who as PersonName].lineUserId

interface Push { to: string, messages: { altText: string, contents: { footer: { contents: { action: { label: string, uri: string } }[] } } }[], retryKey: string }

/** LINE 推給這個人的訊息，依順序 */
async function pushesTo(world: World, who: string): Promise<Push[]> {
  const r = await fetch(`${world.baseURL}/api/dev/test-doubles`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  expect(r.status).toBe(200)
  return ((await r.json()) as { line: Push[] }).line.filter(p => p.to === lineId(who))
}

/** 這則提醒列了哪些場次：「A 羽球場 10:00–11:00」 */
const listed = (p: Push) => p.messages[0]!.altText.split('，')[1]!.split('、')

async function runCron(world: World, job: 'send-reminders' | 'retry-reminders') {
  const r = await fetch(`${world.baseURL}/api/cron/${job}`, { method: 'POST' })
  expect(r.status, await r.text()).toBe(200)
}

async function runDaily(world: World) {
  await runCron(world, 'send-reminders')
  await testDoubles(world, { line: { after_reminder_time: true } })
}

async function setFriend(world: World, who: string, isFriend: boolean) {
  await ensureMember(world, who)
  check(await db.from('users').update({ is_line_friend: isFriend }).eq('line_user_id', lineId(who)), '設定好友狀態')
}

// ─────────────── 準備 ───────────────

Given(re(`${P}已登入，是官方帳號好友`), async ({ world }, who: string) => {
  await world.login(who)
  await setFriend(world, who, true)
})

Given(re(`${P}封鎖了官方帳號，系統收到 LINE 的封鎖通知`), async ({ world }, who: string) => {
  await sendLineEvent(world, who, 'unfollow')
})

Given(re(`LINE (?:這一分鐘推給${P}會回錯誤|推給${P}一直回錯誤)`), async ({ world }, once: string | undefined, always: string | undefined) => {
  await testDoubles(world, { line: { fail: { user: lineId((once ?? always)!), on: true } } })
})

// ─────────────── 排程、付款 ───────────────

When(re('21:00 的提醒排程(?:執行|已經跑過了)'), async ({ world }) => {
  await runDaily(world)
})

When(re('提醒排程又執行一次'), async ({ world }) => {
  await runDaily(world)
})

// 「這一分鐘」會回錯誤，過了 1 分鐘 LINE 就恢復正常
When(re('過了 1 分鐘，重試的排程執行'), async ({ world }) => {
  for (const p of Object.values(PEOPLE)) await testDoubles(world, { line: { fail: { user: p.lineUserId, on: false } } })
  await runCron(world, 'retry-reminders')
})

When(re('重試的排程每分鐘執行，共 (\\d+) 次'), async ({ world }, n: string) => {
  for (let i = 0; i < Number(n); i++) await runCron(world, 'retry-reminders')
})

When(re('重試的排程又執行一次'), async ({ world }) => {
  await runCron(world, 'retry-reminders')
})

When(re(`${P}付款成功，預約「(.+)」${D} ${H} 共 (\\d) 小時`), async ({ world }, who: string, venue: string, date: string, hour: string, hours: string) => {
  await ensureMember(world, who)
  const r = await submitBooking(world, who, venue, date, hour, hours)
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  await startPayment(world, who)
  await payLatest(world, who)
  expect(world.ecpayReplies.at(-1)).toBe('1|OK')
})

// ─────────────── 檢查 ───────────────

Then(re(`${P}(?:總共|馬上)?收到 (\\d+) 則 LINE 提醒`), async ({ world }, who: string, n: string) => {
  expect(await pushesTo(world, who)).toHaveLength(Number(n))
})

Then(re(`${P}(?:馬上)?收到 1 則 LINE 提醒，只列「(.+)」(\\d{2}:00–\\d{2}:00)`), async ({ world }, who: string, venue: string, time: string) => {
  const pushes = await pushesTo(world, who)
  expect(pushes).toHaveLength(1)
  expect(listed(pushes[0]!)).toEqual([`${venue} ${time}`])
})

Then(re(`${P}收到 1 則 LINE 提醒，列出：`), async ({ world }, who: string, table: DataTable) => {
  const pushes = await pushesTo(world, who)
  expect(pushes).toHaveLength(1)
  expect(listed(pushes[0]!)).toEqual(table.hashes().map(r => `${r['場地']} ${r['時段']}`))
  expect(pushes[0]!.messages[0]!.altText).toContain(formatSlotDate(realDate('11/07', world.anchor)))
  world.current = await world.actor(who)
})

Then(re('第 (\\d+) 則只列「(.+)」(\\d{2}:00–\\d{2}:00)'), async ({ world }, n: string, venue: string, time: string) => {
  // 前一步說的是誰的提醒，看那個人的；情境裡只有小明
  expect(listed((await pushesTo(world, '小明'))[Number(n) - 1]!)).toEqual([`${venue} ${time}`])
})

Then(re(`${P}(?:還)?沒有?收到 LINE 提醒`), async ({ world }, who: string) => {
  expect(await pushesTo(world, who)).toEqual([])
})

// 按鈕連到正式網站；測試打開本機的同一頁，確認那一頁真的是我的預約
Then(re('這則提醒有「我的預約」按鈕，點了打開網站的我的預約'), async ({ world }) => {
  const who = world.current!.name
  const { action } = (await pushesTo(world, who))[0]!.messages[0]!.contents.footer.contents[0]!
  expect(action.label).toBe('我的預約')
  await open(world.page, new URL(action.uri).pathname)
  await expect(world.page.getByRole('heading', { level: 1, name: '我的預約' })).toBeVisible()
})

Then(re(`推給${P} ${D} 那則提醒(?:總共試了|還是) (\\d+) 次(?:，不再重試)?`), async ({ world }, who: string, date: string, n: string) => {
  const rows = check(await db.from('line_reminders').select('attempts, status, booking:bookings!inner(date)')
    .eq('user_id', world.userId(who)).eq('booking.date', realDate(date, world.anchor)), '查提醒紀錄')
  expect(rows).toMatchObject([{ attempts: Number(n), status: 'failed' }])
})

Then(re(`${P}在後台的「排程紀錄」看得到${P} ${D} 的提醒推播失敗和錯誤原因`), async ({ world }, admin: string, who: string, date: string) => {
  const page = await world.use(admin)
  await world.login(admin)
  await open(page, '/admin/exports')
  const row = page.getByRole('region', { name: '推播失敗的 LINE 提醒' }).getByRole('row', { name: new RegExp(formatSlotDate(realDate(date, world.anchor)).slice(0, 5)) })
  await expect(row).toContainText(who[0]!)
  await expect(row).toContainText('4')
  await expect(row).toContainText('LINE 回錯誤（500）')
})
