import { afterEach, describe, expect, it, vi } from 'vitest'
import { memberRecords } from '../../../../server/utils/memberRecords'
import { called, fakeDb, fakeDbError, type DbResult } from '../../support/fakeDb'

// 後台會員資料的預約、付款、退款明細（server/utils/memberRecords.ts，D4 規則 1）。

const NOW = new Date('2026-11-06T02:00:00Z')
const SLOT = { date: '2026-11-10', start_hour: 18, hours: 1, venue: { name: 'A 羽球場' } }
const booking = (o = {}) => ({ id: 1, created_at: '2026-11-06T01:00:00+00:00', expires_at: '2026-11-06T01:15:00+00:00', status: 'paid', amount: 300, ...SLOT, ...o })
const payment = (o = {}) => ({
  id: 2, created_at: '2026-11-06T01:01:00+00:00', paid_at: null, receipt_no: null, amount: 300, received_amount: null, status: 'pending',
  returned_at: null, query_count: 0, reconcile_count: 0, anomaly: null, extra_reason: null, booking: { status: 'pending', ...SLOT }, ...o,
})
const refund = (o = {}) => ({
  id: 3, created_at: '2026-11-06T01:05:00+00:00', succeeded_at: null, refund_receipt_no: null, bank_code: '012', account_masked: '＊＊＊9012', amount: 300, status: 'processing', booking: SLOT, ...o,
})

function setup(tables: Record<string, DbResult>) {
  const fake = fakeDb(q => tables[q.table] ?? { data: [], count: 0 })
  vi.stubGlobal('useDb', () => fake.db)
  vi.stubGlobal('dbError', fakeDbError)
  return fake
}

describe('memberRecords', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('沒有任何紀錄：三種都是 0 筆', async () => {
    setup({})
    const none = { total: 0, items: [] }
    expect(await memberRecords(7, NOW)).toEqual({ bookings: none, payments: none, refunds: none })
  })

  it('只查這位會員的，新的在前，最多 50 筆，另外回全部幾筆', async () => {
    const fake = setup({ bookings: { data: [booking()], count: 80 } })
    expect((await memberRecords(7, NOW)).bookings.total).toBe(80)
    const by = (table: string) => fake.queries.find(q => q.table === table)!
    expect(called(by('bookings'), 'eq', 'user_id', 7)).toBe(true)
    expect(called(by('payments'), 'eq', 'booking.user_id', 7)).toBe(true)
    expect(called(by('refunds'), 'eq', 'booking.user_id', 7)).toBe(true)
    for (const t of ['bookings', 'payments', 'refunds']) {
      expect(called(by(t), 'order', 'id', { ascending: false }), t).toBe(true)
      expect(called(by(t), 'limit', 50), t).toBe(true)
    }
  })

  it('預約：過了付款期限的待付款是已失效，結束的場次是已完成', async () => {
    setup({ bookings: { data: [booking(), booking({ status: 'pending' }), booking({ date: '2026-11-05' })], count: 3 } })
    const { bookings } = await memberRecords(7, NOW)
    expect(bookings.items.map(b => b.status)).toEqual(['paid', 'expired', 'done'])
    expect(bookings.items[0]).toEqual({ id: 1, time: '2026-11-06T01:00:00.000Z', amount: 300, venue: 'A 羽球場', date: '2026-11-10', start_hour: 18, hours: 1, status: 'paid' })
  })

  it('付款：付了的用付款時間、實際收到的金額；還沒付的用建立時間；狀態跟付款記錄一樣', async () => {
    setup({ payments: { data: [
      payment({ status: 'paid', paid_at: '2026-11-06T01:10:00+00:00', receipt_no: 'R20261106-0001', received_amount: 250, booking: { status: 'paid', ...SLOT } }),
      payment({ reconcile_count: 2, booking: { status: 'expired', ...SLOT } }),
    ], count: 2 } })
    const { payments } = await memberRecords(7, NOW)
    expect(payments.items[0]).toMatchObject({ time: '2026-11-06T01:10:00.000Z', receipt_no: 'R20261106-0001', amount: 250, status: 'paid' })
    expect(payments.items[1]).toMatchObject({ time: '2026-11-06T01:01:00.000Z', receipt_no: null, amount: 300, status: 'abandoned' })
  })

  it('退款：帳號只有遮罩後的，銀行顯示名稱（查不到就顯示代碼）；成功的用轉帳時間', async () => {
    setup({
      refunds: { data: [refund({ status: 'succeeded', succeeded_at: '2026-11-06T01:06:00+00:00', refund_receipt_no: 'F20261106-0001' }), refund({ bank_code: '999' })], count: 2 },
      banks: { data: [{ code: '012', name: '台北富邦銀行' }] },
    })
    const { refunds } = await memberRecords(7, NOW)
    expect(refunds.items[0]).toMatchObject({ time: '2026-11-06T01:06:00.000Z', refund_receipt_no: 'F20261106-0001', bank: '台北富邦銀行', account_masked: '＊＊＊9012', status: 'succeeded' })
    expect(refunds.items[1]).toMatchObject({ time: '2026-11-06T01:05:00.000Z', bank: '999', status: 'processing' })
  })

  it.each(['bookings', 'payments', 'refunds', 'banks'])('讀 %s 失敗：交給 dbError，不能當成沒有紀錄', async (table) => {
    setup({ [table]: { error: { message: 'boom' } } })
    await expect(memberRecords(7, NOW)).rejects.toMatchObject({ where: `admin.users.${table}` })
  })
})
