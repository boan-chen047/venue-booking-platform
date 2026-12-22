import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as adminQuery from '../../server/utils/adminQuery'
import { buildReport, previousValue, reportBuckets, weekdayOf } from '../../server/utils/report'

// 後台報表的算法（server/utils/report.ts）：後台「報表」和每月存到 Google Drive 的月報表共用。
// 規則來源：D2 R3（已退款只算轉帳成功的）、D2-Q1（使用率扣掉暫停開放），12/22 圖表（趨勢、熱門時段、各場地、成交與流失、顧客）。
// 資料庫換成放在記憶體裡的幾張表：照查詢條件篩，跟真的一樣只回符合的列。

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
    eq: (k: string, v: unknown) => keep(r => r[k] === v),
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

beforeEach(() => {
  tables = {
    venues: [{ id: 1, name: 'A 羽球場', ...VENUE }, { id: 2, name: 'B 桌球室', ...VENUE }],
    payments: [], refunds: [], bookings: [], venue_closures: [], users: [],
  }
  vi.stubGlobal('useDb', () => ({ from }))
  vi.stubGlobal('dbError', (_w: string, e: { message: string }) => { throw new Error(e.message) })
  vi.stubGlobal('fetchAll', async (_w: string, query: (a: number, b: number) => Promise<{ data: Row[] }>) => (await query(0, 999)).data)
  for (const k of ['dayRange', 'nextDate', 'monthRange', 'taipeiStart'] as const) vi.stubGlobal(k, adminQuery[k])
})
afterEach(() => vi.unstubAllGlobals())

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

describe('buildReport', () => {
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
