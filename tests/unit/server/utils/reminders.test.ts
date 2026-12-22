import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextDate } from '../../../../server/utils/adminQuery'
import { fetchAll } from '../../../../server/utils/fetchAll'
import type { LinePush, PushResult } from '../../../../server/utils/lineMessaging'
import { isAfterReminderTime, reminderMessages, retryReminders, sendDailyReminders, sendInstantReminder } from '../../../../server/utils/reminders'
import { called, fakeCreateError, fakeDb, fakeDbError, type FakeQuery } from '../../support/fakeDb'

// 前一天的 LINE 提醒（server/utils/reminders.ts，E2）。整段流程由 BDD 檢查，這裡測 BDD 做不到的：
// 時間的邊界、送了哪些查詢、同時執行、推到一半中斷、資料庫出錯。

const NOW = new Date('2026-12-22T13:00:03Z') // 台灣 21:00:03
const booking = (id: number, userId: number, over: object = {}) => ({
  id, user_id: userId, date: '2026-12-23', start_hour: 10, hours: 1, status: 'paid',
  venue: { name: 'A 羽球場' }, user: { line_user_id: `U${userId}`, is_line_friend: true, is_test: false }, ...over,
})
const pushLine = vi.fn<(p: LinePush) => Promise<PushResult>>()
const list = (messages: object[]) => (messages[0] as { altText: string }).altText

/** bookings 查詢回 bookings；line_reminders 的查詢由 reminders 決定（預設：寫紀錄時全部寫得進去） */
function setup(o: { bookings?: unknown, reminders?: (q: FakeQuery) => { data?: unknown, error?: unknown }, canPush?: boolean } = {}) {
  const fake = fakeDb((q) => {
    if (q.table === 'bookings') return { data: o.bookings ?? [] }
    return o.reminders?.(q) ?? { data: q.op === 'upsert' ? q.payload : [] }
  })
  vi.stubGlobal('useDb', () => fake.db)
  vi.stubGlobal('dbError', fakeDbError)
  vi.stubGlobal('createError', fakeCreateError)
  vi.stubGlobal('fetchAll', fetchAll)
  vi.stubGlobal('nextDate', nextDate)
  vi.stubGlobal('testDoubles', () => null)
  vi.stubGlobal('canPushLine', () => o.canPush ?? true)
  vi.stubGlobal('pushLine', pushLine)
  const ops = (op: string) => fake.queries.filter(q => q.table === 'line_reminders' && q.op === op)
  return { ...fake, ops }
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  pushLine.mockReset().mockResolvedValue({ ok: true })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('isAfterReminderTime 過了 21:00（台灣時間）', () => {
  it.each([
    ['2026-12-22T12:59:59Z', false], // 20:59:59
    ['2026-12-22T13:00:00Z', true], // 21:00:00
    ['2026-12-22T15:59:59Z', true], // 23:59:59
    ['2026-12-22T16:00:00Z', false], // 隔天 00:00：等這一天的 21:00
  ])('%s → %s', (iso, expected) => {
    setup()
    expect(isAfterReminderTime(new Date(iso))).toBe(expected)
  })
})

describe('reminderMessages 提醒的內容', () => {
  it('照時間排、寫出日期（不寫「明天」），按鈕連到我的預約', () => {
    const messages = reminderMessages([booking(2, 1, { start_hour: 18, hours: 2, venue: { name: 'B 桌球室' } }), booking(1, 1)])
    expect(list(messages)).toBe('場次提醒：12/23（三）有 2 個場次，A 羽球場 10:00–11:00、B 桌球室 18:00–20:00')
    expect(JSON.stringify(messages)).toContain('"uri":"https://venue-booking-platform-w1wg.vercel.app/my/bookings"')
    expect(JSON.stringify(messages)).not.toContain('明天')
  })

  it('換了網域就用 Vercel 給的正式網址', () => {
    vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', 'example.com')
    expect(JSON.stringify(reminderMessages([booking(1, 1)]))).toContain('"uri":"https://example.com/my/bookings"')
  })

  it('通知文字不超過 LINE 的 1500 字', () => {
    const many = Array.from({ length: 12 }, (_, i) => booking(i, 1, { venue: { name: '很長的場地名稱'.repeat(30) } }))
    expect(list(reminderMessages(many)).length).toBeLessThanOrEqual(1500)
  })
})

describe('sendDailyReminders 每天 21:00', () => {
  it('只查隔天、已付款、好友、不是測試帳號的', async () => {
    const { queries } = setup()
    expect(await sendDailyReminders()).toEqual({ sent: 0, failed: 0 })
    const q = queries[0]!
    for (const args of [['date', '2026-12-23'], ['status', 'paid'], ['user.is_line_friend', true], ['user.is_test', false]]) {
      expect(called(q, 'eq', ...args), args[0] as string).toBe(true)
    }
  })

  it('一個人兩場合成一則，兩筆紀錄共用同一把 key；另一個人自己一則', async () => {
    const { ops } = setup({ bookings: [booking(1, 1), booking(2, 2), booking(3, 1, { start_hour: 18 })] })
    expect(await sendDailyReminders()).toEqual({ sent: 2, failed: 0 })
    expect(pushLine.mock.calls.map(([p]) => p.to)).toEqual(['U1', 'U2'])
    const rows = ops('upsert')[0]!.payload as { booking_id: number, message_id: string }[]
    expect(rows).toMatchObject([{ booking_id: 1, kind: 'daily', status: 'sending', attempts: 1 }, { booking_id: 3 }])
    expect(new Set([...rows.map(r => r.message_id), pushLine.mock.calls[0]![0].retryKey]).size).toBe(1)
    expect(called(ops('upsert')[0]!, 'upsert', rows, { onConflict: 'booking_id', ignoreDuplicates: true })).toBe(true)
  })

  it('只推寫得進去的（之前沒提醒過的）；都提醒過就不推', async () => {
    setup({ bookings: [booking(1, 1), booking(2, 1, { start_hour: 18 })], reminders: q => (q.op === 'upsert' ? { data: [{ booking_id: 2 }] } : {}) })
    await sendDailyReminders()
    expect(list(pushLine.mock.calls[0]![0].messages)).toContain('有 1 個場次，A 羽球場 18:00–19:00')

    pushLine.mockClear()
    setup({ bookings: [booking(1, 1)], reminders: () => ({ data: [] }) })
    expect(await sendDailyReminders()).toEqual({ sent: 0, failed: 0 })
    expect(pushLine).not.toHaveBeenCalled()
  })

  it('推失敗記下原因；成功記送出時間、清掉錯誤', async () => {
    pushLine.mockResolvedValueOnce({ ok: false, error: 'LINE 回錯誤（500）' })
    const { ops } = setup({ bookings: [booking(1, 1), booking(2, 2)] })
    expect(await sendDailyReminders()).toEqual({ sent: 1, failed: 1 })
    expect(ops('update').map(q => q.payload)).toEqual([
      { status: 'failed', error: 'LINE 回錯誤（500）' },
      { status: 'sent', sent_at: NOW.toISOString(), error: null },
    ])
  })

  it('一位的紀錄寫不進去：不推他，後面的人照推', async () => {
    let first = true
    setup({
      bookings: [booking(1, 1), booking(2, 2)],
      reminders: (q) => {
        if (q.op !== 'upsert') return {}
        if (first) { first = false; return { error: { message: 'boom' } } }
        return { data: q.payload }
      },
    })
    expect(await sendDailyReminders()).toEqual({ sent: 1, failed: 1 })
    expect(pushLine.mock.calls.map(([p]) => p.to)).toEqual(['U2'])
  })

  it('沒設金鑰：回 503，不查也不寫紀錄', async () => {
    const { queries } = setup({ bookings: [booking(1, 1)], canPush: false })
    await expect(sendDailyReminders()).rejects.toMatchObject({ statusCode: 503 })
    expect(queries).toEqual([])
  })
})

describe('sendInstantReminder 21:00 之後才付款成功', () => {
  it('隔天的場次：立刻推，紀錄是 instant', async () => {
    const { ops, queries } = setup({ bookings: booking(1, 1) })
    await sendInstantReminder(1)
    expect(called(queries[0]!, 'eq', 'date', '2026-12-23')).toBe(true)
    expect(pushLine).toHaveBeenCalledOnce()
    expect(ops('upsert')[0]!.payload).toMatchObject([{ booking_id: 1, kind: 'instant' }])
  })

  it('還沒到 21:00、或沒設金鑰：連資料庫都不查', async () => {
    const off = setup({ bookings: booking(1, 1), canPush: false })
    await sendInstantReminder(1)
    vi.setSystemTime(new Date('2026-12-22T12:59:59Z'))
    const early = setup({ bookings: booking(1, 1) })
    await sendInstantReminder(1)
    expect([...off.queries, ...early.queries]).toEqual([])
  })

  it('資料庫出錯也不丟錯：不能讓付款看起來失敗', async () => {
    setup({ bookings: booking(1, 1), reminders: () => ({ error: { message: 'boom' } }) })
    await expect(sendInstantReminder(1)).resolves.toBeUndefined()
    expect(pushLine).not.toHaveBeenCalled()
  })
})

describe('retryReminders 每分鐘重試', () => {
  const row = (id: number, over: object = {}, b: object = {}) => ({ booking_id: id, message_id: 'm1', status: 'failed', attempts: 1, booking: booking(id, 1, b), ...over })
  /** 查詢回 rows；更新次數（搶到這一次）回 claimed */
  const withRows = (rows: unknown[], claimed: unknown[] = [{ booking_id: 1 }]) =>
    setup({ reminders: q => ({ data: q.op === 'select' ? rows : claimed }) })

  it('只查送出中或還沒滿 4 次的、24 小時內、距離上次 50 秒以上、不是測試帳號的', async () => {
    const { queries } = withRows([])
    await retryReminders()
    const q = queries[0]!
    expect(called(q, 'or', 'status.eq.sending,and(status.eq.failed,attempts.lt.4)')).toBe(true)
    expect(called(q, 'gte', 'created_at', '2026-12-21T13:00:03.000Z')).toBe(true)
    expect(called(q, 'lte', 'updated_at', '2026-12-22T12:59:13.000Z')).toBe(true)
    expect(called(q, 'eq', 'booking.user.is_test', false)).toBe(true)
  })

  it('用同一把 key 重送同樣的內容，次數先加 1', async () => {
    const { ops } = withRows([row(1), row(2, {}, { start_hour: 18 })])
    expect(await retryReminders()).toEqual({ sent: 1, failed: 0 })
    expect(pushLine.mock.calls[0]![0]).toMatchObject({ to: 'U1', retryKey: 'm1' })
    expect(ops('update')[0]!.payload).toEqual({ status: 'sending', attempts: 2, message_id: 'm1' })
    expect(called(ops('update')[0]!, 'eq', 'attempts', 1)).toBe(true)
    expect(ops('delete')).toEqual([])
  })

  it('次數加不上去（另一個排程先送了）：這次不送', async () => {
    withRows([row(1)], [])
    expect(await retryReminders()).toEqual({ sent: 0, failed: 0 })
    expect(pushLine).not.toHaveBeenCalled()
  })

  it('其中一場取消了：只列剩下的，內容變了就換一把 key', async () => {
    const { ops } = withRows([row(1, {}, { status: 'cancelling' }), row(2, {}, { start_hour: 18 })])
    await retryReminders()
    expect(called(ops('delete')[0]!, 'in', 'booking_id', [1])).toBe(true)
    const p = pushLine.mock.calls[0]![0]
    expect(list(p.messages)).toContain('有 1 個場次，A 羽球場 18:00–19:00')
    expect(p.retryKey).not.toBe('m1')
    expect(ops('update')[0]!.payload).toMatchObject({ message_id: p.retryKey })
  })

  it.each([
    ['取消了', { status: 'cancelled' }],
    ['封鎖了官方帳號', { user: { line_user_id: 'U1', is_line_friend: false, is_test: false } }],
    ['已經開場', { date: '2026-12-22', start_hour: 20 }],
  ])('%s：不推，紀錄拿掉，不算失敗', async (_name, b) => {
    const { ops } = withRows([row(1, {}, b)])
    expect(await retryReminders()).toEqual({ sent: 0, failed: 0 })
    expect(ops('delete')).toHaveLength(1)
    expect(pushLine).not.toHaveBeenCalled()
  })

  it('第 4 次推到一半中斷：不再送，記成失敗讓後台看得到', async () => {
    const { ops } = withRows([row(1, { status: 'sending', attempts: 4 })])
    expect(await retryReminders()).toEqual({ sent: 0, failed: 1 })
    expect(pushLine).not.toHaveBeenCalled()
    expect(ops('update')[0]!.payload).toEqual({ status: 'failed', error: '推播中斷，不確定有沒有送到' })
  })
})
