import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONFIRMING_QUERY_LIMIT } from '#shared/utils/latePayment'
import type { EcpayResult, TradeQueryStatus } from '../../../../server/utils/ecpay'
import { shouldConfirm } from '../../../../server/utils/refunds'
import {
  CONFIRMING_QUERY_MINUTES,
  confirmOpenRefunds,
  isInTimeReturn,
  isQueryDue,
  queryDuePayments,
  type PaymentToQuery,
} from '../../../../server/utils/scheduled'
import { called, fakeDb, fakeDbError, type FakeQuery } from '../../support/fakeDb'

// 退款排程會載入 refunds.ts，它用到的模擬銀行換成假的
vi.mock('../../../../server/utils/bank', () => ({ transfer: vi.fn(), queryTransfer: vi.fn() }))

// 排程（server/utils/scheduled.ts）：查詢時間的判斷（純函式），以及付款排程 queryDuePayments、退款排程 confirmOpenRefunds。
// 一筆出錯不能卡住後面的。

// 付款建立在 10:00:00、被導回在 10:02:00
const T0 = Date.parse('2026-11-10T10:00:00+08:00')
const RETURNED = Date.parse('2026-11-10T10:02:00+08:00')
const min = (m: number, from = T0) => from + m * 60e3

function pay(kind: PaymentToQuery['kind'], queryCount: number): PaymentToQuery {
  return {
    id: 1, merchant_trade_no: 'VB1T1', booking_id: 1, amount: 300,
    created_at: new Date(T0).toISOString(),
    returned_at: kind === 'confirming' ? new Date(RETURNED).toISOString() : null,
    query_count: queryCount, kind,
  }
}

describe('isInTimeReturn：導回時間必須早於付款期限', () => {
  const expires = '2026-11-10T02:02:00.123456Z'

  it.each([
    ['早 1 微秒算期限內', '2026-11-10T02:02:00.123455Z', true],
    ['剛好相等算逾期', expires, false],
    ['晚 1 微秒算逾期', '2026-11-10T02:02:00.123457Z', false],
  ])('%s', (_rule, returned, expected) => {
    expect(isInTimeReturn(returned, expires)).toBe(expected)
  })

  it.each([
    ['', '000001'],
    ['.1', '100001'],
    ['.12', '120001'],
    ['.123', '123001'],
    ['.1234', '123401'],
    ['.12345', '123451'],
    ['.123456', '123457'],
  ])('小數部分「%s」比 .%s 早 1 微秒', (fraction, nextMicrosecond) => {
    const returned = `2026-11-10T02:02:00${fraction}Z`
    const deadline = `2026-11-10T02:02:00.${nextMicrosecond}Z`
    expect(isInTimeReturn(returned, deadline)).toBe(true)
    expect(isInTimeReturn(deadline, returned)).toBe(false)
  })

  // 015 L252、L286、L369：排程和資料庫用同一個嚴格的導回期限。
  it('前一秒的最後 1 微秒早於下一整秒', () => {
    const returned = '2026-11-10T02:01:59.999999Z'
    const deadline = '2026-11-10T02:02:00Z'
    expect(isInTimeReturn(returned, deadline)).toBe(true)
    expect(isInTimeReturn(deadline, returned)).toBe(false)
  })

  it.each([
    '2026-11-10T02:02:00.123456Z',
    '2026-11-10T02:02:00.123456+00:00',
    '2026-11-10T10:02:00.123456+08:00',
  ])('同一瞬間寫成 %s 時，期限判斷相同', (instant) => {
    expect(isInTimeReturn(instant, expires)).toBe(false)
    expect(isInTimeReturn(expires, instant)).toBe(false)
    expect(isInTimeReturn(instant, '2026-11-10T02:02:00.123457Z')).toBe(true)
  })

  it('導回時間或付款期限無法解析時會丟出錯誤', () => {
    expect(() => isInTimeReturn('invalid', expires)).toThrow('時間格式不對')
    expect(() => isInTimeReturn(expires, 'invalid')).toThrow('時間格式不對')
  })
})

describe('isQueryDue 付款確認中：從被導回起第 10、20、40 分鐘各查一次（02 圖 13）', () => {
  it('排程查滿的次數與後台判定付款確認逾時的門檻相同', () => {
    expect(CONFIRMING_QUERY_MINUTES.length).toBe(CONFIRMING_QUERY_LIMIT)
  })
  it('導回後 9 分 59 秒 → 還不查', () => {
    expect(isQueryDue(pay('confirming', 0), min(10, RETURNED) - 1000)).toBe(false)
  })
  it('導回後剛好 10 分鐘 → 查第 1 次', () => {
    expect(isQueryDue(pay('confirming', 0), min(10, RETURNED))).toBe(true)
  })
  it('從付款建立起算才 10 分鐘、導回才 8 分鐘 → 還不查（從導回的時間算）', () => {
    expect(isQueryDue(pay('confirming', 0), min(10))).toBe(false)
  })
  it('查過 1 次、導回後 19 分鐘 → 還不查', () => {
    expect(isQueryDue(pay('confirming', 1), min(19, RETURNED))).toBe(false)
  })
  it('查過 1 次、導回後 20 分鐘 → 查第 2 次', () => {
    expect(isQueryDue(pay('confirming', 1), min(20, RETURNED))).toBe(true)
  })
  it('查過 2 次、導回後 39 分鐘 → 還不查', () => {
    expect(isQueryDue(pay('confirming', 2), min(39, RETURNED))).toBe(false)
  })
  // 第幾次是最後一次改由資料庫的 finish_confirming_query 判斷（migration 015），PGlite 驗證
  it('查過 2 次、導回後 40 分鐘 → 查第 3 次', () => {
    expect(isQueryDue(pay('confirming', 2), min(40, RETURNED))).toBe(true)
  })
  it('查滿 3 次 → 不再查', () => {
    expect(isQueryDue(pay('confirming', 3), min(600, RETURNED))).toBe(false)
  })
  it('綠界沒回應時次數不變，下一分鐘還會再查（排程每分鐘跑）', () => {
    expect(isQueryDue(pay('confirming', 0), min(11, RETURNED))).toBe(true)
  })
})

describe('isQueryDue 預約已失效、付款還沒結果：從付款建立起第 20、40 分鐘各查一次（功能清單第 19 題）', () => {
  it('建立後 19 分鐘 → 還不查', () => {
    expect(isQueryDue(pay('expired', 0), min(19))).toBe(false)
  })
  it('建立後 20 分鐘 → 查第 1 次', () => {
    expect(isQueryDue(pay('expired', 0), min(20))).toBe(true)
  })
  it('查過 1 次、建立後 40 分鐘 → 查第 2 次', () => {
    expect(isQueryDue(pay('expired', 1), min(40))).toBe(true)
  })
  it('查滿 2 次 → 不再查', () => {
    expect(isQueryDue(pay('expired', 2), min(600))).toBe(false)
  })

  it.each([[0, 20], [1, 40]])('有導回、已查 %i 次，仍從建立起算第 %i 分鐘', (queryCount, minutes) => {
    const returned = { ...pay('expired', queryCount), returned_at: new Date(min(18)).toISOString() }
    expect(isQueryDue(returned, min(minutes) - 1000)).toBe(false)
    expect(isQueryDue(returned, min(minutes))).toBe(true)
  })

  it('有導回且查滿 2 次，仍停止查詢', () => {
    const returned = { ...pay('expired', 2), returned_at: new Date(min(18)).toISOString() }
    expect(isQueryDue(returned, min(600))).toBe(false)
  })
})



// 排程工作的測試用固定的現在時間
const NOW = Date.parse('2026-12-21T06:00:00.000Z')
const MIN = 60e3
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const CONFIG = { merchantId: '3002607', hashKey: 'k', hashIv: 'v', baseUrl: 'https://payment-stage.ecpay.com.tw' }

interface PaymentRow {
  id: number
  merchant_trade_no: string
  booking_id: number
  amount: number
  status: string
  created_at: string
  returned_at: string | null
  query_count: number
  reconcile_count: number
  booking: { status: string, expires_at: string, user: { is_test: boolean } }
}

/** 付款確認中、期限內導回、導回滿 10 分鐘：該查第 1 次 */
const confirmingRow = (id: number, o: Partial<PaymentRow> = {}): PaymentRow => ({
  id, merchant_trade_no: `T${id}`, booking_id: id + 1000, amount: 300, status: 'pending',
  created_at: ago(15 * MIN), returned_at: ago(10 * MIN), query_count: 0, reconcile_count: 0,
  booking: { status: 'payment_confirming', expires_at: ago(5 * MIN), user: { is_test: false } }, ...o,
})
/** 預約已失效、付款建立滿 20 分鐘：該查第 1 次 */
const expiredRow = (id: number, o: Partial<PaymentRow> = {}): PaymentRow => ({
  ...confirmingRow(id), created_at: ago(20 * MIN), returned_at: null, booking: { status: 'expired', expires_at: ago(5 * MIN), user: { is_test: false } }, ...o,
})
/** 一般查詢結束、建立滿 2 小時：該對帳第 1 次 */
const reconcileRow = (id: number, o: Partial<PaymentRow> = {}): PaymentRow => ({
  ...expiredRow(id), created_at: ago(120 * MIN), query_count: 2, ...o,
})

interface Notification { id: number, payload: Record<string, string>, merchant_trade_no: string }

interface World {
  confirming: PaymentRow[]
  followUp: PaymentRow[]
  reconcile: PaymentRow[]
  notifications: Notification[]
  /** 屬於測試帳號的訂單編號（重播時跳過） */
  testTradeNos: string[]
  /** 指定預約時，那幾筆預約的訂單編號 */
  scopeTradeNos: string[]
  /** 領不到的付款（另一輪正在處理） */
  claimTaken: Set<number>
  /** 綠界查詢的回答；null 是沒回應 */
  ecpay: Map<string, TradeQueryStatus | null>
  rpc: (fn: string, args: Record<string, unknown>) => { data?: unknown, error?: unknown }
  releaseError: unknown
}

function world(o: Partial<World> = {}): World {
  return {
    confirming: [], followUp: [], reconcile: [], notifications: [], testTradeNos: [], scopeTradeNos: [],
    claimTaken: new Set(), ecpay: new Map(), rpc: () => ({}), releaseError: null, ...o,
  }
}

const argOf = (q: FakeQuery, method: string, column: string) => q.calls.find(c => c.method === method && c.args[0] === column)?.args[1]

const settlePayment = vi.fn(async (_r: EcpayResult) => ({ outcome: 'paid', bookingId: 1 }))
const processNotification = vi.fn(async (_id: number, _payload: unknown) => 'paid')
const queryTrade = vi.fn()
const ecpayConfig = vi.fn(() => CONFIG)

function setup(w: World) {
  const fake = fakeDb((q) => {
    if (q.table === 'payment_notifications') {
      const after = argOf(q, 'gt', 'id') as number
      const trades = argOf(q, 'in', 'merchant_trade_no') as string[] | undefined
      const limit = q.calls.find(c => c.method === 'limit')!.args[0] as number
      return { data: w.notifications.filter(n => n.id > after && (!trades || trades.includes(n.merchant_trade_no))).slice(0, limit) }
    }
    if (q.table !== 'payments') throw new Error(`unexpected table ${q.table}`)
    if (q.op === 'update') {
      const payload = q.payload as Record<string, unknown>
      if ('lease_token' in payload) return { data: w.claimTaken.has(argOf(q, 'eq', 'id') as number) ? [] : [{ id: argOf(q, 'eq', 'id') }] }
      return { error: w.releaseError }
    }
    if (called(q, 'eq', 'booking.status', 'payment_confirming')) return { data: w.confirming }
    if (called(q, 'in', 'booking.status')) return { data: w.followUp }
    if (called(q, 'in', 'status', ['pending', 'failed'])) return { data: w.reconcile }
    if (called(q, 'eq', 'booking.user.is_test', true)) return { data: w.testTradeNos.map(t => ({ merchant_trade_no: t })) }
    if (called(q, 'in', 'booking_id')) return { data: w.scopeTradeNos.map(t => ({ merchant_trade_no: t })) }
    throw new Error(`unexpected payments query ${JSON.stringify(q.calls)}`)
  }, (fn, args) => w.rpc(fn, args))
  queryTrade.mockImplementation(async (_config: unknown, tradeNo: string) => {
    const status = w.ecpay.get(tradeNo)
    if (status === undefined) throw new Error(`no ecpay answer for ${tradeNo}`)
    if (status === null) return null
    return { status, result: { tradeNo, paid: status === 'paid' } }
  })
  vi.stubGlobal('useDb', () => fake.db)
  vi.stubGlobal('dbError', fakeDbError)
  vi.stubGlobal('ecpayConfig', ecpayConfig)
  vi.stubGlobal('testDoubles', () => null)
  vi.stubGlobal('queryTrade', queryTrade)
  vi.stubGlobal('settlePayment', settlePayment)
  vi.stubGlobal('processNotification', processNotification)
  return fake
}

const claims = (fake: ReturnType<typeof setup>) => fake.queries.filter(q => q.op === 'update' && 'lease_token' in (q.payload as object))
const releases = (fake: ReturnType<typeof setup>) => fake.queries.filter(q => q.op === 'update' && !('lease_token' in (q.payload as object)))
const ZERO = { checked: 0, paid: 0, unpaid: 0, noResponse: 0, expired: 0, replayed: 0, errors: 0 }

describe('isQueryDue 對帳：建立後 2 小時、24 小時各一次', () => {
  const p = (createdAgo: number, reconcile_count: number): PaymentToQuery => ({
    id: 1, merchant_trade_no: 'T1', booking_id: 1, amount: 300, created_at: ago(createdAgo), returned_at: null, query_count: 2, reconcile_count, kind: 'reconcile',
  })
  it.each([
    [119 * MIN, 0, false],
    [120 * MIN, 0, true],
    [1439 * MIN, 1, false],
    [1440 * MIN, 1, true],
    [9999 * MIN, 2, false],
  ])('建立 %i 毫秒、已對帳 %i 次 → %s', (createdAgo, count, due) => {
    expect(isQueryDue(p(createdAgo, count), NOW)).toBe(due)
  })
  it('沒有 reconcile_count 當成 0 次', () => {
    expect(isQueryDue({ ...p(120 * MIN, 0), reconcile_count: undefined }, NOW)).toBe(true)
  })
})

describe('排程工作', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    settlePayment.mockReset().mockResolvedValue({ outcome: 'paid', bookingId: 1 })
    processNotification.mockReset().mockResolvedValue('paid')
    queryTrade.mockReset()
    ecpayConfig.mockClear()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  describe('queryDuePayments 沒有要處理的', () => {
    it('沒有通知、沒有該查的付款：什麼都不做，也不讀綠界設定', async () => {
      const fake = setup(world())
      expect(await queryDuePayments()).toEqual(ZERO)
      expect(ecpayConfig).not.toHaveBeenCalled()
      expect(fake.rpcCalls).toEqual([])
    })
  })

  describe('queryDuePayments 重播中途失敗的綠界通知', () => {
    const n = (id: number, trade = `T${id}`): Notification => ({ id, payload: { MerchantTradeNo: trade }, merchant_trade_no: trade })

    it('收到超過 2 分鐘、24 小時內、檢查碼正確、還沒處理的通知：照 webhook 的規則再處理一次', async () => {
      const fake = setup(world({ notifications: [n(1), n(2)] }))
      expect(await queryDuePayments()).toMatchObject({ replayed: 2, errors: 0 })
      expect(processNotification.mock.calls).toEqual([[1, { MerchantTradeNo: 'T1' }], [2, { MerchantTradeNo: 'T2' }]])
      const q = fake.queries.find(x => x.table === 'payment_notifications')!
      expect(called(q, 'eq', 'is_valid', true)).toBe(true)
      expect(called(q, 'is', 'processed_at', null)).toBe(true)
      expect(called(q, 'lte', 'received_at', ago(2 * MIN))).toBe(true)
      expect(called(q, 'gt', 'received_at', ago(24 * 60 * MIN))).toBe(true)
    })

    it('一則重播失敗：記下來，繼續下一則', async () => {
      setup(world({ notifications: [n(1), n(2)] }))
      processNotification.mockRejectedValueOnce(new Error('boom'))
      expect(await queryDuePayments()).toMatchObject({ replayed: 1, errors: 1 })
      expect(processNotification).toHaveBeenCalledTimes(2)
    })

    it('正式排程：測試帳號的通知不重播', async () => {
      setup(world({ notifications: [n(1), n(2), n(3)], testTradeNos: ['T2'] }))
      expect(await queryDuePayments({ skipTestAccounts: true })).toMatchObject({ replayed: 2 })
      expect(processNotification.mock.calls.map(c => c[0])).toEqual([1, 3])
    })

    it('一輪最多 200 則：超過的留到下一輪', async () => {
      setup(world({ notifications: Array.from({ length: 450 }, (_, i) => n(i + 1)) }))
      expect(await queryDuePayments()).toMatchObject({ replayed: 200 })
    })

    it('前 200 則都是測試帳號的：往後讀下一頁，正常的通知不會一直輪不到', async () => {
      const notifications = Array.from({ length: 250 }, (_, i) => n(i + 1))
      setup(world({ notifications, testTradeNos: notifications.slice(0, 200).map(x => x.merchant_trade_no) }))
      expect(await queryDuePayments({ skipTestAccounts: true })).toMatchObject({ replayed: 50 })
      expect(processNotification.mock.calls[0]![0]).toBe(201)
    })

    it('最多讀 10 頁：全部都是測試帳號時不會一直讀下去', async () => {
      const notifications = Array.from({ length: 2400 }, (_, i) => n(i + 1))
      const fake = setup(world({ notifications, testTradeNos: notifications.map(x => x.merchant_trade_no) }))
      expect(await queryDuePayments({ skipTestAccounts: true })).toMatchObject({ replayed: 0 })
      expect(fake.queries.filter(q => q.table === 'payment_notifications')).toHaveLength(10)
    })

    it('開發模式指定預約：只重播那幾筆預約的通知', async () => {
      setup(world({ notifications: [n(1), n(2)], scopeTradeNos: ['T2'] }))
      expect(await queryDuePayments({ bookingIds: [1002] })).toMatchObject({ replayed: 1 })
      expect(processNotification.mock.calls.map(c => c[0])).toEqual([2])
    })

    it('指定的預約沒有付款：不讀通知', async () => {
      const fake = setup(world({ notifications: [n(1)] }))
      await queryDuePayments({ bookingIds: [9] })
      expect(fake.queries.some(q => q.table === 'payment_notifications')).toBe(false)
    })
  })

  describe('queryDuePayments 向綠界查詢', () => {
    it('先領取再查：條件是狀態、查詢次數跟撈出來時一樣、沒有別人的領取；領取 2 分鐘、記下查詢時間', async () => {
      const fake = setup(world({ confirming: [confirmingRow(1, { query_count: 1, returned_at: ago(20 * MIN) })], ecpay: new Map([['T1', 'paid']]) }))
      await queryDuePayments()
      const [claim] = claims(fake)
      expect(claim!.payload).toMatchObject({ lease_until: new Date(NOW + 2 * MIN).toISOString(), last_queried_at: new Date(NOW).toISOString(), lease_token: expect.any(String) })
      expect(called(claim!, 'eq', 'id', 1)).toBe(true)
      expect(called(claim!, 'in', 'status', ['pending', 'failed'])).toBe(true)
      expect(called(claim!, 'is', 'anomaly', null)).toBe(true)
      expect(called(claim!, 'eq', 'query_count', 1)).toBe(true)
      expect(called(claim!, 'eq', 'reconcile_count', 0)).toBe(true)
      expect(called(claim!, 'or', `lease_until.is.null,lease_until.lt.${new Date(NOW).toISOString()}`)).toBe(true)
    })

    it('處理完放掉自己的領取（只放識別值還是自己的）', async () => {
      const fake = setup(world({ confirming: [confirmingRow(1)], ecpay: new Map([['T1', 'paid']]) }))
      await queryDuePayments()
      const token = (claims(fake)[0]!.payload as { lease_token: string }).lease_token
      const [release] = releases(fake)
      expect(release!.payload).toEqual({ lease_until: null })
      expect(called(release!, 'eq', 'id', 1)).toBe(true)
      expect(called(release!, 'eq', 'lease_token', token)).toBe(true)
    })

    it('每筆的領取識別值都不一樣', async () => {
      const fake = setup(world({ confirming: [confirmingRow(1), confirmingRow(2)], ecpay: new Map([['T1', 'paid'], ['T2', 'paid']]) }))
      await queryDuePayments()
      const [a, b] = claims(fake).map(q => (q.payload as { lease_token: string }).lease_token)
      expect(a).not.toBe(b)
    })

    it('領不到（另一輪正在查）：跳過，不問綠界，也不放領取', async () => {
      const fake = setup(world({ confirming: [confirmingRow(1)], claimTaken: new Set([1]) }))
      expect(await queryDuePayments()).toEqual(ZERO)
      expect(queryTrade).not.toHaveBeenCalled()
      expect(releases(fake)).toEqual([])
    })

    it('已付款：照付款成功入帳', async () => {
      setup(world({ confirming: [confirmingRow(1)], ecpay: new Map([['T1', 'paid']]) }))
      expect(await queryDuePayments()).toMatchObject({ checked: 1, paid: 1, errors: 0 })
      expect(settlePayment).toHaveBeenCalledWith({ tradeNo: 'T1', paid: true })
    })

    it.each(['retry_later', 'amount_mismatch'])('已付款但入帳結果是 %s：不算入帳成功，記成錯誤', async (outcome) => {
      setup(world({ confirming: [confirmingRow(1)], ecpay: new Map([['T1', 'paid']]) }))
      settlePayment.mockResolvedValue({ outcome, bookingId: 1 })
      expect(await queryDuePayments()).toMatchObject({ checked: 1, paid: 0, errors: 1 })
    })

    it('付款確認中、綠界沒回應：這次不算查過，不寫回次數', async () => {
      const fake = setup(world({ confirming: [confirmingRow(1)], ecpay: new Map([['T1', null]]) }))
      expect(await queryDuePayments()).toMatchObject({ checked: 1, noResponse: 1, unpaid: 0 })
      expect(fake.rpcCalls).toEqual([])
      expect(releases(fake)).toHaveLength(1)
    })

    it('付款確認中、還沒付：加查詢次數；最後一次也沒付的改成已失效', async () => {
      const fake = setup(world({
        confirming: [confirmingRow(1), confirmingRow(2, { query_count: 2, returned_at: ago(40 * MIN) })],
        ecpay: new Map([['T1', 'unpaid'], ['T2', 'unpaid']]),
        rpc: (_fn, args) => ({ data: { expired: args.p_payment_id === 2 } }),
      }))
      expect(await queryDuePayments()).toMatchObject({ checked: 2, unpaid: 2, expired: 1 })
      expect(fake.rpcCalls.map(c => [c.fn, c.args.p_payment_id, c.args.p_query_count])).toEqual([
        ['finish_confirming_query', 1, 0],
        ['finish_confirming_query', 2, 2],
      ])
      expect(fake.rpcCalls[0]!.args.p_lease_token).toBe((claims(fake)[0]!.payload as { lease_token: string }).lease_token)
    })

    it('預約已失效、還沒付：加查詢次數（count_payment_query）', async () => {
      const fake = setup(world({ followUp: [expiredRow(1)], ecpay: new Map([['T1', 'unpaid']]) }))
      expect(await queryDuePayments()).toMatchObject({ unpaid: 1 })
      expect(fake.rpcCalls.map(c => c.fn)).toEqual(['count_payment_query'])
      expect(fake.rpcCalls[0]!.args).toMatchObject({ p_payment_id: 1, p_query_count: 0 })
    })

    it('不認得的狀態：前兩次只記下來、不算一次查詢', async () => {
      const fake = setup(world({ confirming: [confirmingRow(1)], ecpay: new Map([['T1', 'unknown']]), rpc: () => ({ data: 0 }) }))
      expect(await queryDuePayments()).toMatchObject({ checked: 1, unpaid: 0 })
      expect(fake.rpcCalls.map(c => c.fn)).toEqual(['note_unknown_query'])
    })

    it('不認得的狀態連續第 3 次：算一次查詢', async () => {
      const fake = setup(world({ confirming: [confirmingRow(1)], ecpay: new Map([['T1', 'unknown']]), rpc: fn => ({ data: fn === 'note_unknown_query' ? 1 : null }) }))
      expect(await queryDuePayments()).toMatchObject({ unpaid: 1 })
      expect(fake.rpcCalls.map(c => c.fn)).toEqual(['note_unknown_query', 'finish_confirming_query'])
    })

    it('付款確認中但這筆是期限過了才導回的：照預約已失效的時程查（從建立時間起 20 分鐘）', async () => {
      const late = confirmingRow(1, { created_at: ago(20 * MIN), returned_at: ago(10 * MIN), booking: { status: 'payment_confirming', expires_at: ago(11 * MIN), user: { is_test: false } } })
      const fake = setup(world({ confirming: [late], ecpay: new Map([['T1', 'unpaid']]) }))
      await queryDuePayments()
      expect(fake.rpcCalls.map(c => c.fn)).toEqual(['count_payment_query'])
    })

    it('剛好在期限那一刻導回：算逾期', async () => {
      const t = ago(10 * MIN)
      const late = confirmingRow(1, { created_at: ago(20 * MIN), returned_at: t, booking: { status: 'payment_confirming', expires_at: t, user: { is_test: false } } })
      const fake = setup(world({ confirming: [late], ecpay: new Map([['T1', 'unpaid']]) }))
      await queryDuePayments()
      expect(fake.rpcCalls.map(c => c.fn)).toEqual(['count_payment_query'])
    })

    it('期限過了才導回、已經查滿 2 次：不再查', async () => {
      const late = confirmingRow(1, { created_at: ago(60 * MIN), query_count: 2, returned_at: ago(30 * MIN), booking: { status: 'payment_confirming', expires_at: ago(31 * MIN), user: { is_test: false } } })
      setup(world({ confirming: [late] }))
      expect(await queryDuePayments()).toEqual(ZERO)
    })

    it('還沒到查詢時間的：不查', async () => {
      setup(world({ confirming: [confirmingRow(1, { returned_at: ago(10 * MIN - 1000) })], followUp: [expiredRow(2, { created_at: ago(19 * MIN) })] }))
      expect(await queryDuePayments()).toEqual(ZERO)
      expect(queryTrade).not.toHaveBeenCalled()
    })

    it('時間格式異常：只跳過那一筆', async () => {
      setup(world({
        confirming: [confirmingRow(1, { returned_at: 'not-a-time' }), confirmingRow(2)],
        ecpay: new Map([['T2', 'paid']]),
      }))
      expect(await queryDuePayments()).toMatchObject({ checked: 1, paid: 1 })
      expect(console.error).toHaveBeenCalledWith('[cron] payment', 1, expect.any(Error))
    })

    it('同一筆同時被兩個查詢撈到：同一輪只問綠界一次', async () => {
      setup(world({ followUp: [expiredRow(1)], reconcile: [reconcileRow(1, { query_count: 0, created_at: ago(120 * MIN) })], ecpay: new Map([['T1', 'unpaid']]) }))
      await queryDuePayments()
      expect(queryTrade).toHaveBeenCalledTimes(1)
    })

    it('同一筆一般查詢不用再查、對帳到時間了：先篩掉不用查的再去重複，對帳不會被擋住', async () => {
      const row = reconcileRow(1, { query_count: 2, created_at: ago(130 * MIN) })
      const fake = setup(world({ followUp: [{ ...row }], reconcile: [row], ecpay: new Map([['T1', 'unpaid']]) }))
      await queryDuePayments()
      expect(fake.rpcCalls.map(c => c.fn)).toEqual(['finish_reconcile'])
    })

    it('一筆出錯：記成錯誤、照樣放掉領取，繼續下一筆', async () => {
      const fake = setup(world({ confirming: [confirmingRow(1), confirmingRow(2)], ecpay: new Map([['T1', 'paid'], ['T2', 'paid']]) }))
      settlePayment.mockRejectedValueOnce(new Error('boom'))
      expect(await queryDuePayments()).toMatchObject({ checked: 2, paid: 1, errors: 1 })
      expect(releases(fake)).toHaveLength(2)
      expect(console.error).toHaveBeenCalledWith('[cron] payment', 1, expect.objectContaining({ message: 'boom' }))
    })

    it('放領取失敗：只記在伺服器，不算錯誤', async () => {
      setup(world({ confirming: [confirmingRow(1)], ecpay: new Map([['T1', 'paid']]), releaseError: { message: 'boom' } }))
      expect(await queryDuePayments()).toMatchObject({ paid: 1, errors: 0 })
      expect(console.error).toHaveBeenCalledWith('[cron] payment.release', 1, { message: 'boom' })
    })

    it('寫回結果時資料庫出錯：記成錯誤', async () => {
      setup(world({ followUp: [expiredRow(1)], ecpay: new Map([['T1', 'unpaid']]), rpc: () => ({ error: { message: 'boom' } }) }))
      expect(await queryDuePayments()).toMatchObject({ unpaid: 1, errors: 1 })
    })

    it('正式排程跳過測試帳號；開發模式只處理指定的預約', async () => {
      const fake = setup(world({ scopeTradeNos: [] }))
      await queryDuePayments({ skipTestAccounts: true, bookingIds: [5] })
      const due = fake.queries.filter(q => q.table === 'payments' && q.op === 'select' && called(q, 'limit', 200))
      expect(due).toHaveLength(3)
      for (const q of due) {
        expect(called(q, 'eq', 'booking.user.is_test', false)).toBe(true)
        expect(called(q, 'in', 'booking_id', [5])).toBe(true)
      }
    })
  })

  describe('queryDuePayments 對帳', () => {
    const run = async (row: PaymentRow, status: TradeQueryStatus | null) => {
      const fake = setup(world({ reconcile: [row], ecpay: new Map([[row.merchant_trade_no, status]]) }))
      const result = await queryDuePayments()
      return { result, rpc: fake.rpcCalls }
    }

    it('綠界沒回應：也算一次對帳，而且是「還不知道結果」', async () => {
      const { result, rpc } = await run(reconcileRow(1), null)
      expect(result).toMatchObject({ noResponse: 1 })
      expect(rpc).toEqual([{ fn: 'finish_reconcile', args: expect.objectContaining({ p_payment_id: 1, p_reconcile_count: 0, p_unresolved: true }) }])
    })

    it('被導回過（綠界說成功）卻查到還沒付、一般查詢沒查滿：還不知道結果（最後一次會標需人工對帳）', async () => {
      const { rpc } = await run(reconcileRow(1, { returned_at: ago(110 * MIN), query_count: 1 }), 'unpaid')
      expect(rpc[0]!.args.p_unresolved).toBe(true)
    })

    it.each([
      ['沒被導回過（進了綠界就關掉）', { returned_at: null }],
      ['綠界已經明確通知失敗', { status: 'failed', returned_at: ago(110 * MIN), query_count: 1 }],
      ['已經查滿 3 次（標過付款確認逾時）', { returned_at: ago(110 * MIN), query_count: 3 }],
    ])('%s、查到還沒付：安靜結束', async (_label, o) => {
      const { rpc } = await run(reconcileRow(1, o as Partial<PaymentRow>), 'unpaid')
      expect(rpc[0]!.args.p_unresolved).toBe(false)
    })

    it('不認得的狀態：直接算一次對帳、還不知道結果（不經過連續 3 次）', async () => {
      const { rpc } = await run(reconcileRow(1, { returned_at: null }), 'unknown')
      expect(rpc.map(c => c.fn)).toEqual(['finish_reconcile'])
      expect(rpc[0]!.args.p_unresolved).toBe(true)
    })

    it('第 2 次對帳（24 小時）：帶目前的對帳次數', async () => {
      const { rpc } = await run(reconcileRow(1, { created_at: ago(1440 * MIN), reconcile_count: 1 }), 'unpaid')
      expect(rpc[0]!.args.p_reconcile_count).toBe(1)
    })
  })

  describe('confirmOpenRefunds 退款排程', () => {
    const refund = (id: number, o: Record<string, unknown> = {}) => ({
      id, status: 'confirming', amount: 300, created_at: ago(10 * MIN), confirming_since: ago(MIN), booking_id: id + 1000, booking: { user: { is_test: false } }, ...o,
    })

    function setupRefunds(rows: unknown[], error: unknown = null) {
      const fake = fakeDb(() => ({ data: rows, error }))
      const confirmRefund = vi.fn(async (_f: unknown) => 'changed')
      vi.stubGlobal('useDb', () => fake.db)
      vi.stubGlobal('dbError', fakeDbError)
      vi.stubGlobal('shouldConfirm', shouldConfirm)
      vi.stubGlobal('confirmRefund', confirmRefund)
      return { fake, confirmRefund }
    }

    it('該查的逐筆查，不把關聯的預約資料傳下去', async () => {
      const { confirmRefund } = setupRefunds([refund(1), refund(2)])
      expect(await confirmOpenRefunds()).toEqual({ checked: 2, errors: 0 })
      expect(confirmRefund.mock.calls[0]![0]).toEqual({ id: 1, status: 'confirming', amount: 300, created_at: ago(10 * MIN), confirming_since: ago(MIN), booking_id: 1001 })
    })

    it('時間門檻再確認一次：確認中未滿 5 秒、滿 30 分鐘的不查', async () => {
      const { confirmRefund } = setupRefunds([refund(1, { confirming_since: ago(4999) }), refund(2, { confirming_since: ago(30 * MIN) }), refund(3)])
      expect(await confirmOpenRefunds()).toEqual({ checked: 1, errors: 0 })
      expect(confirmRefund.mock.calls.map(c => (c[0] as { id: number }).id)).toEqual([3])
    })

    it('一筆出錯：記下來，繼續下一筆', async () => {
      const { confirmRefund } = setupRefunds([refund(1), refund(2)])
      confirmRefund.mockRejectedValueOnce(new Error('boom'))
      expect(await confirmOpenRefunds()).toEqual({ checked: 1, errors: 1 })
      expect(console.error).toHaveBeenCalledWith('[cron] refund', 1, expect.any(Error))
    })

    it('查詢條件：在資料庫就篩好時間，先查沒查過、最久沒查的，最多 200 筆；正式排程跳過測試帳號', async () => {
      const { fake } = setupRefunds([])
      await confirmOpenRefunds({ skipTestAccounts: true, bookingIds: [7] })
      const q = fake.queries[0]!
      expect(called(q, 'or', `and(status.eq.processing,created_at.lte.${ago(2 * MIN)}),and(status.eq.confirming,confirming_since.lte.${ago(5000)},confirming_since.gt.${ago(30 * MIN)})`)).toBe(true)
      expect(called(q, 'eq', 'booking.user.is_test', false)).toBe(true)
      expect(called(q, 'in', 'booking_id', [7])).toBe(true)
      expect(called(q, 'order', 'last_checked_at', { ascending: true, nullsFirst: true })).toBe(true)
      expect(called(q, 'limit', 200)).toBe(true)
    })

    it('讀退款失敗：交給 dbError', async () => {
      setupRefunds(null as unknown as unknown[], { message: 'boom' })
      await expect(confirmOpenRefunds()).rejects.toMatchObject({ where: 'cron.refunds' })
    })
  })
})
