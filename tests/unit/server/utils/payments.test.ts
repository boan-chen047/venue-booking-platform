import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseNotification, type EcpayParams, type EcpayResult } from '../../../../server/utils/ecpay'
import { isSettled, processNotification, settlePayment, type SettleOutcome } from '../../../../server/utils/payments'
import { called, fakeCreateError, fakeDb, fakeDbError } from '../../support/fakeDb'

// 把綠界的付款結果寫進資料庫（server/utils/payments.ts）：伺服器通知、通知重播、主動查詢共用的入帳規則。

const paidResult = (overrides: Partial<EcpayResult> = {}): EcpayResult => ({
  tradeNo: 'T20261221000012',
  paid: true,
  awaiting: false,
  amount: 300,
  ecpayTradeNo: '2412211000001',
  paymentType: 'Credit_CreditCard',
  simulated: false,
  paidAt: '2026-12-21T10:00:00+08:00',
  ...overrides,
})

const notification = (overrides: EcpayParams = {}): EcpayParams => ({
  MerchantTradeNo: 'T20261221000012',
  RtnCode: '1',
  TradeAmt: '300',
  TradeNo: '2412211000001',
  PaymentType: 'Credit_CreditCard',
  SimulatePaid: '0',
  PaymentDate: '2026/12/21 10:00:00',
  ...overrides,
})

const sendInstantReminder = vi.fn(async (_id: number) => {})

function setup(rpc: Parameters<typeof fakeDb>[1] = () => ({ data: { result: 'paid', booking_id: 12 } }), update: { error: unknown } = { error: null }) {
  const fake = fakeDb(() => update, rpc)
  vi.stubGlobal('useDb', () => fake.db)
  vi.stubGlobal('dbError', fakeDbError)
  vi.stubGlobal('createError', fakeCreateError)
  vi.stubGlobal('parseNotification', parseNotification)
  vi.stubGlobal('sendInstantReminder', sendInstantReminder)
  return fake
}

beforeEach(() => {
  vi.useFakeTimers()
  sendInstantReminder.mockClear()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('settlePayment 之後的 LINE 提醒（E2 規則 4）', () => {
  it.each(['paid', 'already_paid'])('%s：交給 sendInstantReminder 判斷要不要立刻推', async (result) => {
    setup(() => ({ data: { result, booking_id: 12 } }))
    await settlePayment(paidResult())
    expect(sendInstantReminder).toHaveBeenCalledExactlyOnceWith(12)
  })

  it.each(['refund_pending', 'duplicate_paid', 'amount_mismatch', 'not_found'])('%s：預約沒有成立，不推', async (result) => {
    setup(() => ({ data: { result, booking_id: 12 } }))
    await settlePayment(paidResult())
    expect(sendInstantReminder).not.toHaveBeenCalled()
  })
})

describe('settlePayment 入帳', () => {
  it('付款結果待確認（10300066）：什麼都不改', async () => {
    const fake = setup()
    expect(await settlePayment(paidResult({ paid: false, awaiting: true }))).toEqual({ outcome: 'awaiting', bookingId: null })
    expect(fake.rpcCalls).toEqual([])
  })

  it('付款失敗：mark_payment_failed，沒有綠界交易編號送空字串', async () => {
    const fake = setup()
    expect(await settlePayment(paidResult({ paid: false, ecpayTradeNo: null }))).toEqual({ outcome: 'failed', bookingId: null })
    expect(fake.rpcCalls).toEqual([{ fn: 'mark_payment_failed', args: { p_trade_no: 'T20261221000012', p_ecpay_trade_no: '' } }])
  })

  it('付款失敗但資料庫出錯：交給 dbError', async () => {
    setup(() => ({ error: { message: 'boom' } }))
    await expect(settlePayment(paidResult({ paid: false }))).rejects.toMatchObject({ where: 'mark_payment_failed' })
  })

  it('付款成功：mark_paid 帶金額、綠界交易編號、付款方式、綠界記錄的付款時間，回傳資料庫的結果', async () => {
    const fake = setup()
    expect(await settlePayment(paidResult())).toEqual({ outcome: 'paid', bookingId: 12 })
    expect(fake.rpcCalls).toEqual([{
      fn: 'mark_paid',
      args: { p_trade_no: 'T20261221000012', p_amount: 300, p_ecpay_trade_no: '2412211000001', p_payment_type: 'Credit_CreditCard', p_paid_at: '2026-12-21T10:00:00+08:00' },
    }])
  })

  it('沒有綠界交易編號、付款方式、付款時間：送空字串和 undefined（讓資料庫用預設值）', async () => {
    const fake = setup()
    await settlePayment(paidResult({ ecpayTradeNo: null, paymentType: null, paidAt: null }))
    expect(fake.rpcCalls[0]!.args).toMatchObject({ p_ecpay_trade_no: '', p_payment_type: '', p_paid_at: undefined })
  })

  it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY])('金額 %s 不是整數：送 -1，一定對不上', async (amount) => {
    const fake = setup()
    await settlePayment(paidResult({ amount }))
    expect(fake.rpcCalls[0]!.args.p_amount).toBe(-1)
  })

  it.each<SettleOutcome>(['already_paid', 'refund_pending', 'duplicate_paid', 'amount_mismatch', 'not_found'])('資料庫回 %s：照實回傳', async (result) => {
    setup(() => ({ data: { result } }))
    expect(await settlePayment(paidResult())).toEqual({ outcome: result, bookingId: null })
  })

  it('時段被剛過期的待付款占著（RETRY_SLOT）：等 300 毫秒再試，第二次成功就入帳', async () => {
    let n = 0
    const fake = setup(() => (++n === 1 ? { error: { message: 'RETRY_SLOT' } } : { data: { result: 'paid', booking_id: 12 } }))
    const done = settlePayment(paidResult())
    await vi.advanceTimersByTimeAsync(299)
    expect(fake.rpcCalls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(await done).toEqual({ outcome: 'paid', bookingId: 12 })
    expect(fake.rpcCalls).toHaveLength(2)
  })

  it('RETRY_SLOT 連續 3 次：這次先不處理（retry_later），間隔 300、600 毫秒，不會一直重試', async () => {
    const fake = setup(() => ({ error: { message: 'RETRY_SLOT' } }))
    const done = settlePayment(paidResult())
    await vi.advanceTimersByTimeAsync(300)
    expect(fake.rpcCalls).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(599)
    expect(fake.rpcCalls).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(await done).toEqual({ outcome: 'retry_later', bookingId: null })
    expect(fake.rpcCalls).toHaveLength(3)
  })

  it('其他資料庫錯誤：交給 dbError，不重試', async () => {
    const fake = setup(() => ({ error: { message: 'deadlock' } }))
    await expect(settlePayment(paidResult())).rejects.toMatchObject({ where: 'mark_paid' })
    expect(fake.rpcCalls).toHaveLength(1)
  })
})

describe('isSettled 能不能回綠界 1|OK、標成已處理', () => {
  it.each<[SettleOutcome, boolean]>([
    ['paid', true],
    ['already_paid', true],
    ['refund_pending', true],
    ['duplicate_paid', true],
    ['amount_mismatch', true],
    ['failed', true],
    ['awaiting', true],
    ['not_found', false],
    ['retry_later', false],
  ])('%s → %s', (outcome, expected) => {
    expect(isSettled(outcome)).toBe(expected)
  })
})

describe('processNotification 處理一則綠界通知', () => {
  const NOW = Date.parse('2026-12-21T02:00:05.000Z')
  beforeEach(() => vi.setSystemTime(NOW))

  it('付款成功：入帳後通知標成已處理，記下結果', async () => {
    const fake = setup()
    expect(await processNotification(55, notification())).toBe('paid')
    expect(fake.rpcCalls.map(c => c.fn)).toEqual(['mark_paid'])
    const [update] = fake.queries
    expect(update).toMatchObject({ table: 'payment_notifications', op: 'update', payload: { processed_at: new Date(NOW).toISOString(), result: 'paid' } })
    expect(update!.payload).not.toHaveProperty('is_valid')
    expect(called(update!, 'eq', 'id', 55)).toBe(true)
  })

  it('綠界後台「模擬付款」：不入帳，通知標成已處理、結果 simulated', async () => {
    const fake = setup()
    expect(await processNotification(55, notification({ SimulatePaid: '1' }))).toBe('simulated')
    expect(fake.rpcCalls).toEqual([])
    expect(fake.queries[0]).toMatchObject({ op: 'update', payload: { result: 'simulated' } })
  })

  it('金額不符：標成已處理，同時把通知標成無效（後台看得到原始通知）', async () => {
    const fake = setup(() => ({ data: { result: 'amount_mismatch', booking_id: 12 } }))
    expect(await processNotification(55, notification({ TradeAmt: '299' }))).toBe('amount_mismatch')
    expect(fake.rpcCalls[0]!.args.p_amount).toBe(299)
    expect(fake.queries[0]!.payload).toMatchObject({ result: 'amount_mismatch', is_valid: false, invalid_reason: 'amount_mismatch' })
  })

  it('付款失敗：記為失敗，也標成已處理', async () => {
    const fake = setup()
    expect(await processNotification(55, notification({ RtnCode: '10100248' }))).toBe('failed')
    expect(fake.rpcCalls.map(c => c.fn)).toEqual(['mark_payment_failed'])
    expect(fake.queries[0]!.payload).toMatchObject({ result: 'failed' })
  })

  it.each<SettleOutcome>(['not_found'])('%s：不標已處理，讓綠界重送、排程重播', async (result) => {
    const fake = setup(() => ({ data: { result } }))
    expect(await processNotification(55, notification())).toBe(result)
    expect(fake.queries).toEqual([])
  })

  it('retry_later：不標已處理', async () => {
    const fake = setup(() => ({ error: { message: 'RETRY_SLOT' } }))
    const done = processNotification(55, notification())
    await vi.runAllTimersAsync()
    expect(await done).toBe('retry_later')
    expect(fake.queries).toEqual([])
  })

  it('標已處理時資料庫出錯：交給 dbError（綠界會重送）', async () => {
    setup(undefined, { error: { message: 'boom' } })
    await expect(processNotification(55, notification())).rejects.toMatchObject({ where: 'webhook.processed' })
  })
})
