import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dateText, monthText, money, recentMonths, shortDateTime } from '../../../../app/composables/useAdminText'

// 後台各頁共用的文字（app/composables/useAdminText.ts）。時間一律照台北顯示。

describe('後台的文字', () => {
  it('shortDateTime：「12/21 08:05」台北時間', () => {
    expect(shortDateTime('2026-12-21T00:05:00Z')).toBe('12/21 08:05')
    expect(shortDateTime('2026-12-20T16:00:00Z')).toBe('12/21 00:00')
  })

  it('dateText：「2026/12/21」台北時間', () => {
    expect(dateText('2026-12-20T16:00:00Z')).toBe('2026/12/21')
    expect(dateText('2026-12-20T15:59:59Z')).toBe('2026/12/20')
  })

  it.each([
    [0, '$0'],
    [300, '$300'],
    [12345, '$12,345'],
    [1234567, '$1,234,567'],
  ])('money %i → %s', (n, expected) => {
    expect(money(n)).toBe(expected)
  })

  it.each([
    ['2026-11', '2026 年 11 月'],
    ['2027-01', '2027 年 1 月'],
  ])('monthText %s → %s', (month, expected) => {
    expect(monthText(month)).toBe(expected)
  })
})

describe('recentMonths 月份下拉的選項', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
  afterEach(() => vi.useRealTimers())

  it('這個月往回 12 個月，由新到舊，跨年', () => {
    vi.setSystemTime(Date.parse('2026-03-10T00:00:00Z'))
    const months = recentMonths()
    expect(months).toHaveLength(12)
    expect(months.slice(0, 4)).toEqual(['2026-03', '2026-02', '2026-01', '2025-12'])
    expect(months.at(-1)).toBe('2025-04')
  })

  it('照台北的這個月：UTC 月底晚上已經是台北的下個月', () => {
    vi.setSystemTime(Date.parse('2026-12-31T16:00:00Z'))
    expect(recentMonths(2)).toEqual(['2027-01', '2026-12'])
  })
})
