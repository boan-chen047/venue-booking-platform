import { describe, expect, it } from 'vitest'
import { CONFIRMING_QUERY_LIMIT } from '#shared/utils/latePayment'
import { CONFIRMING_QUERY_MINUTES, isInTimeReturn, isQueryDue, type PaymentToQuery } from '../../server/utils/scheduled'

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
