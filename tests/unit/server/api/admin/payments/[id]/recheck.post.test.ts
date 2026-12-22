import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeDb, fakeDbError } from '../../../../../support/fakeDb'

// 後台付款記錄的「重新查詢」（server/api/admin/payments/[id]/recheck.post.ts）：改到資料的要寫操作紀錄。

async function run(o: { query?: unknown, outcome?: string, auditError?: unknown }) {
  const fake = fakeDb(q => q.table === 'payments'
    ? { data: { id: 5, merchant_trade_no: 'T5', amount: 300, status: 'pending' } }
    : { error: o.auditError ?? null })
  const globals = {
    defineEventHandler: (fn: unknown) => fn, requireAdmin: async () => ({ id: 9 }), idParam: () => 5,
    useDb: () => fake.db, dbError: fakeDbError, adminFail: (code: string) => { throw new Error(code) },
    ecpayConfig: () => ({}), queryEcpay: async () => (o.query === undefined ? { status: 'paid', result: {} } : o.query),
    settlePayment: async () => ({ outcome: o.outcome, bookingId: 1 }),
  }
  for (const [k, v] of Object.entries(globals)) vi.stubGlobal(k, v)
  vi.resetModules()
  const handler = (await import('../../../../../../../server/api/admin/payments/[id]/recheck.post')).default as unknown as (e: unknown) => Promise<{ result: string }>
  const { result } = await handler({})
  return { result, audits: fake.queries.filter(q => q.table === 'audit_logs').map(q => q.payload) }
}

describe('重新查詢付款', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each(['paid', 'refund_pending', 'duplicate_paid', 'amount_mismatch'])('查到已付款（%s）：寫一筆操作紀錄', async (outcome) => {
    const r = await run({ outcome })
    expect(r.result).toBe(outcome)
    expect(r.audits).toEqual([{
      admin_id: 9, action: 'payment_recheck', target_type: 'payment', target_id: 5, before: { status: 'pending' }, after: { status: outcome },
    }])
  })

  it.each([
    ['別的地方已經入帳', { outcome: 'already_paid' }, 'already_paid'],
    ['還沒付款', { query: { status: 'unpaid' } }, 'unpaid'],
    ['綠界沒回應', { query: null }, 'no_response'],
  ])('%s：沒改到資料，不寫', async (_, o, result) => {
    expect(await run(o)).toEqual({ result, audits: [] })
  })

  it('操作紀錄寫不進去：錢已經入帳，照實回報結果', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await run({ outcome: 'paid', auditError: { message: 'boom' } })).result).toBe('paid')
    expect(log).toHaveBeenCalled()
  })
})
