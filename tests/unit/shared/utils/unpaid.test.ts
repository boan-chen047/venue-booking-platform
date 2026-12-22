import { describe, expect, it } from 'vitest'
import { currentUnpaidCount, taipeiMonth } from '#shared/utils/unpaid'

describe('taipeiMonth：以台北時間的午夜切換月份', () => {
  it.each([
    ['2026-11-30T15:59:59Z', '2026-11'],
    ['2026-11-30T16:00:00Z', '2026-12'],
    ['2026-12-31T15:59:59Z', '2026-12'],
    ['2026-12-31T16:00:00Z', '2027-01'],
  ])('世界協調時間 %s 屬於台北月份 %s', (instant, expected) => {
    expect(taipeiMonth(new Date(instant))).toBe(expected)
  })
})

describe('currentUnpaidCount：只計入台北當月的未付款次數', () => {
  it.each([
    { rule: '月份欄位為空', unpaidMonth: null, expected: 0 },
    { rule: '月份是台北當月', unpaidMonth: '2027-01', expected: 3 },
    { rule: '月份是上一年 12 月', unpaidMonth: '2026-12', expected: 0 },
  ])('$rule 時顯示 $expected 次', ({ unpaidMonth, expected }) => {
    const now = new Date('2026-12-31T16:00:00Z')
    expect(currentUnpaidCount({ unpaid_count: 3, unpaid_month: unpaidMonth }, now)).toBe(expected)
  })

  it('台北跨月前一秒仍計入舊月份，午夜起顯示 0 次', () => {
    const user = { unpaid_count: 2, unpaid_month: '2026-11' }
    expect(currentUnpaidCount(user, new Date('2026-11-30T15:59:59Z'))).toBe(2)
    expect(currentUnpaidCount(user, new Date('2026-11-30T16:00:00Z'))).toBe(0)
  })
})
