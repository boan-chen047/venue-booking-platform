import { describe, expect, it } from 'vitest'
import { CONFIRMING_QUERY_LIMIT } from '#shared/utils/latePayment'
import { CONFIRMING_QUERY_MINUTES, isLastQuery, isQueryDue, type PaymentToQuery } from '../../server/utils/scheduled'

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
  it('查過 2 次、導回後 40 分鐘 → 查第 3 次，這是最後一次', () => {
    expect(isQueryDue(pay('confirming', 2), min(40, RETURNED))).toBe(true)
    expect(isLastQuery(pay('confirming', 2))).toBe(true)
  })
  it('第 1、2 次不是最後一次', () => {
    expect(isLastQuery(pay('confirming', 0))).toBe(false)
    expect(isLastQuery(pay('confirming', 1))).toBe(false)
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
    expect(isLastQuery(pay('expired', 0))).toBe(false)
  })
  it('查過 1 次、建立後 40 分鐘 → 查第 2 次，這是最後一次', () => {
    expect(isQueryDue(pay('expired', 1), min(40))).toBe(true)
    expect(isLastQuery(pay('expired', 1))).toBe(true)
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
