import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dayRange, monthRange, nextDate, taipeiStart } from '../../../../server/utils/adminQuery'
import { fetchAll } from '../../../../server/utils/fetchAll'
import { buildReport, previousValue, receivedBetween, reportBuckets, weekdayOf } from '../../../../server/utils/report'
import { called, fakeDb, fakeDbError, type FakeQuery } from '../../support/fakeDb'

// 營收與使用率報表（server/utils/report.ts）：後台報表和每月 1 日的月報表共用，數字要一樣。
// 規則來源：D2 R3（已退款只算轉帳成功的）、D2-Q1（使用率扣掉暫停開放）、12/22 圖表（趨勢、熱門時段、各場地、成交與流失、顧客）。
// 前半檢查送了哪些查詢、分頁和資料庫出錯；後半「圖表」用放在記憶體裡的幾張表，照查詢條件篩，檢查算出來的數字。

interface Rows {
  paid?: Array<{ amount: number, received_amount: number | null }>
  refunded?: Array<{ amount: number }>
  refunding?: Array<{ amount: number }>
  venues?: Array<{ id: number, name: string, open_hour: number, close_hour: number }>
  bookings?: Array<{ venue_id: number, hours: number }>
  closures?: Array<{ venue_id: number, start_hour: number, end_hour: number }>
  venuesError?: unknown
  bookingsError?: unknown
}

const A = { id: 1, name: 'A 羽球場', open_hour: 9, close_hour: 21 }
const B = { id: 2, name: 'B 籃球場', open_hour: 8, close_hour: 22 }

/** fetchAll 一頁一頁讀：照 .range(from, to) 切 */
function page<T>(q: FakeQuery, rows: T[]): T[] {
  const range = q.calls.find(c => c.method === 'range')
  return range ? rows.slice(range.args[0] as number, (range.args[1] as number) + 1) : rows
}

function setup(rows: Rows) {
  const fake = fakeDb((q) => {
    if (q.table === 'payments') return { data: page(q, rows.paid ?? []) }
    if (q.table === 'refunds') return { data: page(q, called(q, 'eq', 'status', 'succeeded') ? rows.refunded ?? [] : rows.refunding ?? []) }
    if (q.table === 'venues') return { data: rows.venues ?? [], error: rows.venuesError ?? null }
    if (q.table === 'bookings') return { data: page(q, (rows.bookings ?? []).map(b => ({ date: '2026-12-21', start_hour: 9, ...b }))), error: rows.bookingsError ?? null }
    if (q.table === 'users') return { count: 0 }
    if (q.table === 'venue_closures') return { data: page(q, rows.closures ?? []) }
    throw new Error(`unexpected table ${q.table}`)
  })
  vi.stubGlobal('useDb', () => fake.db)
  vi.stubGlobal('dbError', fakeDbError)
  vi.stubGlobal('fetchAll', fetchAll)
  vi.stubGlobal('dayRange', dayRange)
  vi.stubGlobal('monthRange', monthRange)
  vi.stubGlobal('nextDate', nextDate)
  vi.stubGlobal('taipeiStart', taipeiStart)
  return fake
}

const venueRow = (report: Awaited<ReturnType<typeof buildReport>>, id: number) => report.venues.find(v => v.id === id)!

afterEach(() => vi.unstubAllGlobals())

describe('buildReport 金額', () => {
  it('已收款用實際收到的金額（received_amount），沒有才用訂單金額；實收淨額＝已收款－已退款', async () => {
    setup({
      paid: [{ amount: 300, received_amount: null }, { amount: 400, received_amount: 350 }, { amount: 200, received_amount: null }],
      refunded: [{ amount: 300 }],
      refunding: [{ amount: 200 }, { amount: 150 }],
    })
    const r = await buildReport('day', '2026-12-21')
    expect(r).toMatchObject({ period: 'day', value: '2026-12-21', received: 850, refunded: 300, refunding: 350, net: 550 })
  })

  it('沒有任何資料：全部是 0', async () => {
    setup({ venues: [A] })
    expect(await buildReport('month', '2026-12')).toMatchObject({
      period: 'month', value: '2026-12', received: 0, refunded: 0, refunding: 0, net: 0,
      venues: [{ id: 1, name: 'A 羽球場', paid_hours: 0, open_hours: 372, usage_pct: 0, revenue: 0 }],
    })
  })

  it('超過 1000 筆：一頁一頁讀完，不會少算', async () => {
    setup({ paid: Array.from({ length: 2500 }, () => ({ amount: 1, received_amount: null })) })
    expect((await buildReport('month', '2026-12')).received).toBe(2500)
  })
})

describe('buildReport 查詢範圍', () => {
  it('一天：付款、退款照台北時間當天 00:00 到隔天 00:00；場次照日期', async () => {
    const fake = setup({})
    await buildReport('day', '2026-12-31')
    const by = (table: string) => fake.queries.filter(q => q.table === table)
    const paid = by('payments')[0]!
    expect(called(paid, 'in', 'status', ['paid', 'refunded'])).toBe(true)
    expect(called(paid, 'gte', 'paid_at', '2026-12-31T00:00:00+08:00')).toBe(true)
    expect(called(paid, 'lt', 'paid_at', '2027-01-01T00:00:00+08:00')).toBe(true)
    const [refunded, refunding] = by('refunds')
    expect(called(refunded!, 'gte', 'succeeded_at', '2026-12-31T00:00:00+08:00')).toBe(true)
    expect(called(refunding!, 'in', 'status', ['processing', 'confirming'])).toBe(true)
    expect(called(refunding!, 'gte', 'created_at', '2026-12-31T00:00:00+08:00')).toBe(true)
    const bookings = by('bookings')[0]!
    expect(called(bookings, 'eq', 'status', 'paid')).toBe(true)
    expect(called(bookings, 'gte', 'date', '2026-12-31')).toBe(true)
    expect(called(bookings, 'lt', 'date', '2027-01-01')).toBe(true)
    expect(called(by('venues')[0]!, 'eq', 'is_active', true)).toBe(true)
  })

  it('一個月：當月 1 日到下個月 1 日', async () => {
    const fake = setup({})
    await buildReport('month', '2026-12')
    const paid = fake.queries.find(q => q.table === 'payments')!
    expect(called(paid, 'gte', 'paid_at', '2026-12-01T00:00:00+08:00')).toBe(true)
    expect(called(paid, 'lt', 'paid_at', '2027-01-01T00:00:00+08:00')).toBe(true)
    const closures = fake.queries.find(q => q.table === 'venue_closures')!
    expect(called(closures, 'gte', 'date', '2026-12-01')).toBe(true)
    expect(called(closures, 'lt', 'date', '2027-01-01')).toBe(true)
  })
})

describe('buildReport 使用率', () => {
  it('已付款時數 ÷ 開放時數，四捨五入到整數', async () => {
    setup({ venues: [A, B], bookings: [{ venue_id: 1, hours: 2 }, { venue_id: 1, hours: 2 }, { venue_id: 2, hours: 3 }] })
    const r = await buildReport('day', '2026-12-21')
    expect(venueRow(r, 1)).toEqual({ id: 1, name: 'A 羽球場', paid_hours: 4, open_hours: 12, usage_pct: 33, revenue: 0 })
    expect(venueRow(r, 2)).toEqual({ id: 2, name: 'B 籃球場', paid_hours: 3, open_hours: 14, usage_pct: 21, revenue: 0 })
  })

  it('一個月的開放時數＝每天開放時數 × 當月天數（2 月平年 28 天）', async () => {
    setup({ venues: [A] })
    expect(venueRow(await buildReport('month', '2027-02'), 1).open_hours).toBe(12 * 28)
    setup({ venues: [A] })
    expect(venueRow(await buildReport('month', '2028-02'), 1).open_hours).toBe(12 * 29)
  })

  it('暫停開放扣掉開放時數，但只扣跟目前開放時間重疊的部分', async () => {
    setup({
      venues: [A],
      bookings: [{ venue_id: 1, hours: 6 }],
      // 07～11 只有 09～11 在開放時間內；20～23 只有 20～21
      closures: [{ venue_id: 1, start_hour: 7, end_hour: 11 }, { venue_id: 1, start_hour: 20, end_hour: 23 }],
    })
    expect(venueRow(await buildReport('day', '2026-12-21'), 1)).toMatchObject({ open_hours: 9, usage_pct: 67 })
  })

  it('完全在開放時間外的暫停開放不扣；停用場地的暫停開放不算', async () => {
    setup({
      venues: [A],
      closures: [{ venue_id: 1, start_hour: 5, end_hour: 9 }, { venue_id: 99, start_hour: 9, end_hour: 21 }],
    })
    expect(venueRow(await buildReport('day', '2026-12-21'), 1).open_hours).toBe(12)
  })

  it('整天暫停開放：開放時數 0，使用率 0（不會除以 0）', async () => {
    setup({ venues: [A], closures: [{ venue_id: 1, start_hour: 9, end_hour: 21 }] })
    expect(venueRow(await buildReport('day', '2026-12-21'), 1)).toMatchObject({ open_hours: 0, usage_pct: 0 })
  })

  it('開放時數算出來是負的（資料異常）：顯示 0，使用率 0', async () => {
    setup({ venues: [A], closures: [{ venue_id: 1, start_hour: 9, end_hour: 21 }, { venue_id: 1, start_hour: 9, end_hour: 21 }] })
    expect(venueRow(await buildReport('day', '2026-12-21'), 1)).toMatchObject({ open_hours: 0, usage_pct: 0 })
  })

  it('只列啟用中的場地，照資料庫給的順序；停用場地的預約不出現', async () => {
    setup({ venues: [B, A], bookings: [{ venue_id: 99, hours: 3 }] })
    const r = await buildReport('day', '2026-12-21')
    expect(r.venues.map(v => v.id)).toEqual([2, 1])
  })
})

describe('buildReport 資料庫出錯', () => {
  it('讀場地失敗：交給 dbError', async () => {
    setup({ venuesError: { message: 'boom' } })
    await expect(buildReport('day', '2026-12-21')).rejects.toMatchObject({ where: 'admin.reports.venues' })
  })

  it('讀預約失敗：交給 dbError（不能少算當成 0）', async () => {
    setup({ venues: [A], bookingsError: { message: 'boom' } })
    await expect(buildReport('day', '2026-12-21')).rejects.toMatchObject({ where: 'admin.reports.bookings' })
  })
})

describe('receivedBetween 一段時間收到的錢', () => {
  it('跟報表同一套算法：實際收到的金額、筆數', async () => {
    const fake = setup({ paid: [{ amount: 300, received_amount: null }, { amount: 400, received_amount: 350 }] })
    expect(await receivedBetween('2026-12-01T00:00:00+08:00', '2027-01-01T00:00:00+08:00')).toEqual({ received: 650, count: 2 })
    const q = fake.queries[0]!
    expect(called(q, 'in', 'status', ['paid', 'refunded'])).toBe(true)
    expect(called(q, 'gte', 'paid_at', '2026-12-01T00:00:00+08:00')).toBe(true)
    expect(called(q, 'lt', 'paid_at', '2027-01-01T00:00:00+08:00')).toBe(true)
  })

  it('沒有付款：0 元 0 筆', async () => {
    setup({})
    expect(await receivedBetween('a', 'b')).toEqual({ received: 0, count: 0 })
  })
})

// ─────────────── 圖表（12/22） ───────────────

describe('previousValue 上一期', () => {
  it.each([
    ['day', '2026-03-01', '2026-02-28'],
    ['day', '2026-01-01', '2025-12-31'],
    ['month', '2026-01', '2025-12'],
    ['month', '2026-12', '2026-11'],
    ['year', '2026', '2025'],
  ] as const)('%s %s → %s', (period, value, expected) => {
    expect(previousValue(period, value)).toBe(expected)
  })
})

describe('reportBuckets 趨勢的格子', () => {
  beforeEach(() => { setup({}) }) // 日期範圍的共用函式

  it('一年 12 格、2 月 28 格、閏年 2 月 29 格、一天 24 格', () => {
    expect(reportBuckets('year', '2026').buckets).toHaveLength(12)
    expect(reportBuckets('month', '2026-02').buckets).toHaveLength(28)
    expect(reportBuckets('month', '2028-02').buckets).toHaveLength(29)
    expect(reportBuckets('day', '2026-11-10').buckets).toHaveLength(24)
  })

  it('照台灣時間分：UTC 16:00 已經是隔天 00:00', () => {
    const iso = '2026-11-30T16:00:00Z'
    expect(reportBuckets('month', '2026-12').keyOf(iso)).toBe('2026-12-01')
    expect(reportBuckets('year', '2026').keyOf(iso)).toBe('2026-12')
    expect(reportBuckets('day', '2026-12-01').keyOf(iso)).toBe('00')
  })
})

it('weekdayOf：星期一是 0、星期日是 6', () => {
  expect(weekdayOf('2026-11-09')).toBe(0)
  expect(weekdayOf('2026-11-15')).toBe(6)
})

type Row = Record<string, unknown>
let tables: Record<string, Row[]>

/** 假的查詢：支援報表用到的條件 */
function from(name: string) {
  let rows = [...(tables[name] ?? [])]
  // 時間用時刻比、日期用字串比
  const val = (v: unknown) => (typeof v === 'string' && v.includes('T') ? Date.parse(v) : v as number | string)
  const keep = (f: (r: Row) => boolean) => { rows = rows.filter(f); return q }
  const q = {
    select: () => q,
    order: () => q,
    // is_test 可能在關聯的預約、會員上（booking.user.is_test）；資料沒寫的就是真的會員
    eq: (k: string, v: unknown) => keep(r => (k.endsWith('is_test') ? k.split('.').reduce<unknown>((o, p) => (o as Row | undefined)?.[p], r) ?? false : r[k]) === v),
    in: (k: string, vs: unknown[]) => keep(r => vs.includes(r[k])),
    not: (k: string) => keep(r => r[k] !== null),
    gte: (k: string, v: unknown) => keep(r => r[k] !== null && val(r[k]) >= val(v)),
    lt: (k: string, v: unknown) => keep(r => r[k] !== null && val(r[k]) < val(v)),
    range: async (a: number, b: number) => ({ data: rows.slice(a, b + 1), error: null }),
    then: (done: (r: unknown) => unknown) => Promise.resolve({ data: rows, count: rows.length, error: null }).then(done),
  }
  return q
}

const VENUE = { is_active: true, open_hour: 9, close_hour: 21 }
const pay = (paid_at: string, amount: number, venue_id: number, user_id: number, more: Row = {}): Row =>
  ({ status: 'paid', paid_at, amount, received_amount: null, booking: { venue_id, user_id }, ...more })

describe('buildReport 圖表（12/22）', () => {
  beforeEach(() => {
    tables = {
      venues: [{ id: 1, name: 'A 羽球場', ...VENUE }, { id: 2, name: 'B 桌球室', ...VENUE }],
      payments: [], refunds: [], bookings: [], venue_closures: [], users: [],
    }
    vi.stubGlobal('useDb', () => ({ from }))
    vi.stubGlobal('dbError', (_w: string, e: { message: string }) => { throw new Error(e.message) })
    vi.stubGlobal('fetchAll', async (_w: string, query: (a: number, b: number) => Promise<{ data: Row[] }>) => (await query(0, 999)).data)
    for (const k of ['dayRange', 'nextDate', 'monthRange', 'taipeiStart'] as const) vi.stubGlobal(k, { dayRange, nextDate, monthRange, taipeiStart }[k])
  })

  it('沒有任何資料：都是 0，格子還是齊的', async () => {
    const r = await buildReport('month', '2026-11')
    expect(r).toMatchObject({ received: 0, refunded: 0, net: 0, funnel: { submitted: 0 }, customers: { paying: 0, returning: 0 } })
    expect(r.trend).toHaveLength(30)
    expect(r.heatmap.cells).toHaveLength(7)
  })

  it('收款、退款照台灣時間算進當月和當天；趨勢加起來等於總數；上一期另外算', async () => {
    tables.payments = [
      pay('2026-10-31T16:00:00Z', 300, 1, 1), // 台灣 11/1 00:00
      pay('2026-11-10T04:00:00Z', 600, 2, 2, { status: 'refunded' }), // 後來退款的照樣算收款
      pay('2026-11-10T05:00:00Z', 300, 1, 1, { received_amount: 250 }), // 實際收到的金額不一樣
      pay('2026-10-31T15:59:59Z', 900, 1, 1), // 台灣 10/31，算上個月
      pay('2026-11-10T04:00:00Z', 999, 1, 1, { status: 'pending' }),
    ]
    tables.refunds = [
      { status: 'succeeded', amount: 600, succeeded_at: '2026-11-11T02:00:00Z', created_at: '2026-11-10T06:00:00Z' },
      { status: 'confirming', amount: 300, succeeded_at: null, created_at: '2026-11-12T02:00:00Z' },
    ]
    const r = await buildReport('month', '2026-11')
    expect(r).toMatchObject({ received: 1150, refunded: 600, refunding: 300, net: 550, previous: { value: '2026-10', received: 900, refunded: 0, net: 900 } })
    expect(r.trend[0]).toEqual({ key: '2026-11-01', label: '1 日', received: 300, refunded: 0 })
    expect(r.trend[9]).toMatchObject({ received: 850 })
    expect(r.trend[10]).toMatchObject({ refunded: 600 })
    expect(r.trend.reduce((s, t) => s + t.received, 0)).toBe(r.received)
    expect(r.venues.map(v => [v.name, v.revenue])).toEqual([['A 羽球場', 550], ['B 桌球室', 600]])
  })

  it('使用率扣掉暫停開放（3 ÷（12 − 2）＝30%）；熱門時段每個小時各算 1', async () => {
    tables.bookings = [
      { venue_id: 1, user_id: 1, date: '2026-11-10', start_hour: 18, hours: 3, status: 'paid', paid_at: '2026-11-06T02:00:00Z', created_at: '2026-11-06T02:00:00Z' },
      { venue_id: 1, user_id: 1, date: '2026-11-10', start_hour: 13, hours: 1, status: 'refund_pending', paid_at: '2026-11-06T02:00:00Z', created_at: '2026-11-06T02:00:00Z' },
    ]
    tables.venue_closures = [{ venue_id: 1, date: '2026-11-10', start_hour: 9, end_hour: 11 }]
    const r = await buildReport('day', '2026-11-10')
    expect(r.venues[0]).toMatchObject({ paid_hours: 3, open_hours: 10, usage_pct: 30 })
    expect(r.heatmap.hours).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20])
    expect(r.heatmap.cells[1]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1]) // 11/10 星期二
    expect(r.heatmap.cells.flat().reduce((a, b) => a + b, 0)).toBe(3)
  })

  it('成交與流失：每筆預約只算一種結果，加起來等於送出的筆數', async () => {
    const b = (status: string, paid: boolean) => ({ venue_id: 1, user_id: 1, date: '2026-12-31', start_hour: 9, hours: 1, status, paid_at: paid ? '2026-11-10T02:00:00Z' : null, created_at: '2026-11-10T01:00:00Z' })
    tables.bookings = [
      b('paid', true), b('paid', true), b('cancelled', true), b('refund_pending', true), b('cancelling', true),
      b('expired', false), b('cancelled', false), b('pending', false), b('payment_confirming', false),
      { ...b('paid', true), created_at: '2026-10-01T01:00:00Z' }, // 上個月送出的不算
    ]
    const { funnel: f } = await buildReport('month', '2026-11')
    expect(f).toEqual({ submitted: 9, paid: 5, cancelled_after_paid: 3, unpaid: 2, waiting: 2 })
    expect(f.paid + f.unpaid + f.waiting).toBe(f.submitted)
  })

  it('測試帳號的付款、退款、預約、會員都不算（12/23）', async () => {
    const user = { is_test: true }
    const at = '2026-11-10T02:00:00Z'
    tables.payments = [pay(at, 300, 1, 1), pay(at, 900, 1, 9, { booking: { venue_id: 1, user_id: 9, user } }), pay('2026-10-10T02:00:00Z', 900, 1, 9, { booking: { venue_id: 1, user_id: 9, user } })]
    tables.refunds = [
      { status: 'succeeded', amount: 900, succeeded_at: at, created_at: at, booking: { user } },
      { status: 'succeeded', amount: 900, succeeded_at: '2026-10-10T02:00:00Z', created_at: at, booking: { user } },
      { status: 'confirming', amount: 900, succeeded_at: null, created_at: at, booking: { user } },
    ]
    tables.bookings = [
      { venue_id: 1, user_id: 1, date: '2026-11-12', start_hour: 9, hours: 1, status: 'paid', paid_at: at, created_at: at },
      { venue_id: 1, user_id: 9, date: '2026-11-12', start_hour: 10, hours: 3, status: 'paid', paid_at: at, created_at: at, user },
    ]
    tables.users = [{ id: 1, created_at: at }, { id: 9, created_at: at, is_test: true }]
    const r = await buildReport('month', '2026-11')
    expect(r).toMatchObject({ received: 300, refunded: 0, refunding: 0, net: 300, previous: { received: 0, refunded: 0 }, funnel: { submitted: 1 }, customers: { new_members: 1, paying: 1 } })
    expect(r.venues[0]).toMatchObject({ paid_hours: 1, revenue: 300 })
    expect(r.heatmap.cells.flat().reduce((a, b) => a + b, 0)).toBe(1)
    // 付款記錄的「已收款」跟報表一樣
    expect(await receivedBetween('2026-11-01T00:00:00+08:00', '2026-12-01T00:00:00+08:00')).toEqual({ received: 300, count: 1 })
  })

  it('顧客：同一位付兩次算一位；這段期間以前付過款才算回頭客', async () => {
    tables.payments = [pay('2026-11-10T02:00:00Z', 300, 1, 1), pay('2026-11-11T02:00:00Z', 300, 1, 1), pay('2026-11-12T02:00:00Z', 300, 1, 2)]
    tables.bookings = [
      { user_id: 1, date: '2026-09-02', status: 'paid', paid_at: '2026-09-01T02:00:00Z', created_at: '2026-09-01T01:00:00Z' },
      { user_id: 2, date: '2026-12-31', status: 'paid', paid_at: '2026-11-12T02:00:00Z', created_at: '2026-11-12T01:00:00Z' },
      { user_id: 3, date: '2026-09-02', status: 'paid', paid_at: '2026-09-01T02:00:00Z', created_at: '2026-09-01T01:00:00Z' },
    ]
    tables.users = [{ id: 2, created_at: '2026-11-12T00:00:00Z' }, { id: 1, created_at: '2026-09-01T00:00:00Z' }]
    expect((await buildReport('month', '2026-11')).customers).toEqual({ new_members: 1, paying: 2, returning: 1 })
  })
})
