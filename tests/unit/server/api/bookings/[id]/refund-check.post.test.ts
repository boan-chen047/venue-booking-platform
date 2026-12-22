import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RefundStatus } from '#shared/types/status'
import type { QueryResult } from '../../../../../../server/utils/bank'
import { autoCheckStopped, confirmRefund, shouldConfirm } from '../../../../../../server/utils/refunds'
import { confirmOpenRefunds } from '../../../../../../server/utils/scheduled'

const { queryTransferMock, transferMock } = vi.hoisted(() => ({
  queryTransferMock: vi.fn<(ref: string) => Promise<QueryResult>>(),
  transferMock: vi.fn(),
}))

vi.mock('../../../../../../server/utils/bank', () => ({
  queryTransfer: queryTransferMock,
  transfer: transferMock,
}))

// 門檻取自規格，讓正式程式的常數改錯時測試能抓到。
const SPEC_CONFIRM_AFTER_MS = 5_000
const SPEC_PROCESSING_STALE_MS = 120_000
const SPEC_CONFIRM_GIVE_UP_MS = 1_800_000
const NOW = Date.parse('2026-11-28T06:00:00.000Z')
const MEMBER_ID = 1
const BOOKING_ID = 12
const ago = (ms: number) => new Date(NOW - ms).toISOString()

type RefundCheckHandler = typeof import('../../../../../../server/api/bookings/[id]/refund-check.post').default
const fakeEvent = {} as Parameters<RefundCheckHandler>[0]

interface RefundRow {
  id: number
  booking_id: number
  status: RefundStatus
  amount: number
  bank_code: string
  account_masked: string
  refund_receipt_no: string | null
  succeeded_at: string | null
  failure_reason: string | null
  receipt_customer_name: string | null
  created_at: string
  confirming_since: string | null
}

function makeRefund(overrides: Partial<RefundRow> = {}): RefundRow {
  return {
    id: 101,
    booking_id: BOOKING_ID,
    status: 'confirming',
    amount: 300,
    bank_code: '012',
    account_masked: '123＊＊＊＊89012',
    refund_receipt_no: null,
    succeeded_at: null,
    failure_reason: null,
    receipt_customer_name: '小明',
    created_at: ago(60_000),
    confirming_since: ago(SPEC_CONFIRM_AFTER_MS),
    ...overrides,
  }
}

function createFakeDb(refundRow: RefundRow, ownerId = MEMBER_ID) {
  const calls: string[] = []
  const writes = vi.fn<(operation: string, args: unknown) => void>()
  const booking = {
    id: refundRow.booking_id,
    user_id: ownerId,
    date: '2026-12-10',
    start_hour: 18,
    hours: 1,
    amount: 300,
    status: 'cancelling',
    created_at: ago(3_600_000),
    expires_at: ago(2_700_000),
    cancelled_at: ago(1_800_000),
    paid_at: ago(3_000_000),
    venue: { id: 1, name: 'A 羽球場', type: '羽球場' },
    payments: [{
      status: 'paid',
      receipt_no: 'R20261128-0001',
      paid_at: ago(3_000_000),
      payment_type: 'Credit_CreditCard',
      receipt_customer_name: '小明',
    }],
  }
  const findBooking = vi.fn(async (column: string, id: number) => ({
    data: column === 'id' && id === booking.id ? { ...booking, refunds: [{ ...refundRow }] } : null,
    error: null,
  }))

  const db = {
    from(table: string) {
      const rejectWrite = (operation: string) => (args?: unknown) => {
        writes(`${table}.${operation}`, args)
        throw new Error(`unexpected write: ${table}.${operation}`)
      }

      return {
        select() {
          if (table === 'bookings') {
            return { eq: (column: string, id: number) => ({ maybeSingle: () => findBooking(column, id) }) }
          }
          if (table === 'banks') {
            return { eq: () => ({ maybeSingle: async () => ({ data: { name: '台北富邦' }, error: null }) }) }
          }
          if (table === 'refunds') {
            // 排程的查詢（12/07 起在資料庫就篩時間、排序、限筆數）：這裡只看狀態，時間門檻交給排程裡的 shouldConfirm 再確認
            const result = async () => ({
              data: refundRow.status === 'processing' || refundRow.status === 'confirming'
                ? [{ ...refundRow, booking: { user_id: ownerId } }]
                : [],
              error: null,
            })
            const chain = {
              or: () => chain,
              not: () => chain,
              in: () => chain,
              order: () => chain,
              limit: result,
            }
            return chain
          }
          throw new Error(`unexpected table: ${table}`)
        },
        insert: rejectWrite('insert'),
        update: rejectWrite('update'),
        upsert: rejectWrite('upsert'),
        delete: rejectWrite('delete'),
      }
    },
    async rpc(fn: string, args: unknown) {
      writes(fn, args)
      calls.push(`rpc:${fn}`)
      if (fn === 'mark_refund_confirming') {
        // 讓測試能分辨呼叫資料庫函式與等到寫入完成的先後。
        await Promise.resolve()
        refundRow.status = 'confirming'
        refundRow.confirming_since ??= new Date().toISOString()
        calls.push('rpc:mark_refund_confirming:done')
      }
      return { data: null, error: null }
    },
  }

  return { db, calls, writes, findBooking }
}

function setupGlobals(db: ReturnType<typeof createFakeDb>['db'], bookingId = BOOKING_ID) {
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('getRouterParam', () => String(bookingId))
  vi.stubGlobal('createError', (options: object) => Object.assign(new Error('HTTP_ERROR'), options))
  vi.stubGlobal('requireMember', async () => ({ id: MEMBER_ID }))
  vi.stubGlobal('useDb', () => db)
  vi.stubGlobal('dbError', (where: string, error: unknown) => {
    throw new Error(`${where}: ${JSON.stringify(error)}`)
  })
  vi.stubGlobal('shouldConfirm', shouldConfirm)
  vi.stubGlobal('autoCheckStopped', autoCheckStopped)
  vi.stubGlobal('confirmRefund', confirmRefund)
}

describe('退款查詢端點與排程邏輯', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    queryTransferMock.mockReset()
    transferMock.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    expect(transferMock).not.toHaveBeenCalled()
  })

  it('a. GET 明細在確認中剛滿 5 秒與處理中剛滿 2 分鐘皆維持唯讀', async () => {
    queryTransferMock.mockResolvedValue({ kind: 'transferred', transferRef: 'MB0000000101' })

    for (const row of [
      makeRefund(),
      makeRefund({ status: 'processing', created_at: ago(SPEC_PROCESSING_STALE_MS), confirming_since: null }),
    ]) {
      const { db, writes } = createFakeDb(row)
      const originalStatus = row.status
      setupGlobals(db)
      const { default: getBooking } = await import('../../../../../../server/api/bookings/[id]/index.get')

      const res = await getBooking(fakeEvent)

      expect(res.refund?.status).toBe(originalStatus)
      expect(queryTransferMock).not.toHaveBeenCalled()
      expect(writes).not.toHaveBeenCalled()
    }
  })

  it.each([
    ['剛滿 5 秒', SPEC_CONFIRM_AFTER_MS],
    ['未滿 30 分鐘（差 1 毫秒）', SPEC_CONFIRM_GIVE_UP_MS - 1],
  ])('b. POST refund-check 在確認中%s時查銀行一次並呼叫 complete_refund', async (_label, elapsed) => {
    // 建立時間刻意早於確認起點，驗證以 confirming_since 計時。
    const row = makeRefund({ created_at: ago(elapsed + 60_000), confirming_since: ago(elapsed) })
    const { db, writes } = createFakeDb(row)
    setupGlobals(db)
    queryTransferMock.mockResolvedValueOnce({ kind: 'transferred', transferRef: 'MB0000000101' })

    const { default: refundCheck } = await import('../../../../../../server/api/bookings/[id]/refund-check.post')

    expect(await refundCheck(fakeEvent)).toEqual({ checked: true })
    expect(queryTransferMock.mock.calls).toEqual([['101']])
    expect(writes.mock.calls).toEqual([['complete_refund', { p_refund_id: 101, p_transfer_ref: 'MB0000000101' }]])
  })

  it('c. POST refund-check 在建立已 60 秒但確認中未滿 5 秒時跳過查詢與寫入', async () => {
    const row = makeRefund({ confirming_since: ago(SPEC_CONFIRM_AFTER_MS - 1) })
    const { db, writes } = createFakeDb(row)
    setupGlobals(db)

    const { default: refundCheck } = await import('../../../../../../server/api/bookings/[id]/refund-check.post')

    expect(await refundCheck(fakeEvent)).toEqual({ checked: false })
    expect(queryTransferMock).not.toHaveBeenCalled()
    expect(writes).not.toHaveBeenCalled()
  })

  it.each([
    ['剛滿 30 分鐘', SPEC_CONFIRM_GIVE_UP_MS],
    ['超過 30 分鐘', SPEC_CONFIRM_GIVE_UP_MS + 60_000],
  ])('d. 確認中%s時，POST 與排程邏輯都停止自動查詢與寫入', async (_label, elapsed) => {
    const row = makeRefund({ created_at: ago(elapsed + 60_000), confirming_since: ago(elapsed) })
    const { db, writes } = createFakeDb(row)
    setupGlobals(db)

    const { default: refundCheck } = await import('../../../../../../server/api/bookings/[id]/refund-check.post')

    expect(await refundCheck(fakeEvent)).toEqual({ checked: false })
    expect(await confirmOpenRefunds()).toEqual({ checked: 0, errors: 0 })
    expect(queryTransferMock).not.toHaveBeenCalled()
    expect(writes).not.toHaveBeenCalled()
  })

  it('e1. 處理中差 1 毫秒滿 2 分鐘時，POST 與排程邏輯都不查銀行、不寫資料庫', async () => {
    const row = makeRefund({ status: 'processing', created_at: ago(SPEC_PROCESSING_STALE_MS - 1), confirming_since: null })
    const { db, writes } = createFakeDb(row)
    setupGlobals(db)

    const { default: refundCheck } = await import('../../../../../../server/api/bookings/[id]/refund-check.post')

    expect(await refundCheck(fakeEvent)).toEqual({ checked: false })
    expect(await confirmOpenRefunds()).toEqual({ checked: 0, errors: 0 })
    expect(queryTransferMock).not.toHaveBeenCalled()
    expect(writes).not.toHaveBeenCalled()
  })

  it('e2. 處理中剛滿 2 分鐘時先完成 mark_refund_confirming 再查銀行，後續依 confirming_since 計時', async () => {
    for (const run of ['post', 'cron'] as const) {
      vi.setSystemTime(NOW)
      queryTransferMock.mockClear()
      const row = makeRefund({ status: 'processing', created_at: ago(SPEC_PROCESSING_STALE_MS), confirming_since: null })
      const { db, calls, writes } = createFakeDb(row)
      setupGlobals(db)
      queryTransferMock.mockImplementationOnce(async (ref) => {
        calls.push(`bank:${ref}:${row.status}`)
        return { kind: 'no_answer' }
      })
      const { default: refundCheck } = await import('../../../../../../server/api/bookings/[id]/refund-check.post')

      const expectCheck = async (checked: boolean) => {
        if (run === 'post') {
          expect(await refundCheck(fakeEvent)).toEqual({ checked })
        }
        else {
          expect(await confirmOpenRefunds()).toEqual({ checked: checked ? 1 : 0, errors: 0 })
        }
      }

      await expectCheck(true)
      expect(calls).toEqual(['rpc:mark_refund_confirming', 'rpc:mark_refund_confirming:done', 'bank:101:confirming', 'rpc:touch_refund_check'])
      expect(writes.mock.calls).toEqual([['mark_refund_confirming', { p_refund_id: 101 }], ['touch_refund_check', { p_refund_id: 101 }]])
      expect(queryTransferMock.mock.calls).toEqual([['101']])
      expect(row.confirming_since).toBe(new Date(NOW).toISOString())

      // 之後以資料庫記下的 confirming_since 驗證後續門檻。
      queryTransferMock.mockClear()
      vi.setSystemTime(NOW + SPEC_CONFIRM_AFTER_MS - 1)
      await expectCheck(false)
      expect(queryTransferMock).not.toHaveBeenCalled()

      vi.setSystemTime(NOW + SPEC_CONFIRM_AFTER_MS)
      queryTransferMock.mockResolvedValueOnce({ kind: 'no_answer' })
      await expectCheck(true)
      expect(queryTransferMock.mock.calls).toEqual([['101']])

      queryTransferMock.mockClear()
      vi.setSystemTime(NOW + SPEC_CONFIRM_GIVE_UP_MS)
      await expectCheck(false)
      expect(queryTransferMock).not.toHaveBeenCalled()
      // 銀行沒回覆時記下查詢時間（touch_refund_check，排程先查最久沒查的），不算改狀態
      expect(writes.mock.calls.filter(([fn]) => fn !== 'touch_refund_check')).toEqual([['mark_refund_confirming', { p_refund_id: 101 }]])
    }
  })

  it('第 6 項. POST refund-check 查別人的預約回 404，不查銀行、不寫資料庫', async () => {
    const otherBookingId = 34
    // 預約存在，且退款已達查詢門檻，能驗證是擁有者檢查擋下請求。
    const row = makeRefund({ booking_id: otherBookingId })
    const { db, findBooking, writes } = createFakeDb(row, 2)
    setupGlobals(db, otherBookingId)
    queryTransferMock.mockResolvedValue({ kind: 'transferred', transferRef: 'MB0000000101' })

    const { default: refundCheck } = await import('../../../../../../server/api/bookings/[id]/refund-check.post')

    await expect(refundCheck(fakeEvent)).rejects.toMatchObject({
      statusCode: 404,
      data: { code: 'NOT_FOUND' },
    })
    expect(findBooking.mock.calls).toEqual([['id', otherBookingId]])
    expect(queryTransferMock).not.toHaveBeenCalled()
    expect(writes).not.toHaveBeenCalled()
  })
})
