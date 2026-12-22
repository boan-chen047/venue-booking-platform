import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isCalendarDate } from '../../../../server/utils/adminActions'
import {
  customerLabel,
  dateParam,
  dayRange,
  monthParam,
  monthRange,
  nextDate,
  nextMonthStart,
  taipeiStart,
} from '../../../../server/utils/adminQuery'

// 後台查詢共用的小工具（server/utils/adminQuery.ts）。
// 「今天」都照台北時間：UTC 16:00 以後已經是台北的隔天。

// 台北 2026-12-21 01:30（UTC 還是 12/20）
const NOW = Date.parse('2026-12-20T17:30:00.000Z')

describe('網址上的日期、月份', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    vi.stubGlobal('isCalendarDate', isCalendarDate)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('dateParam：真的存在的日期照用', () => {
    expect(dateParam('2026-02-28')).toBe('2026-02-28')
  })

  it.each([
    ['沒帶', undefined],
    ['不存在的日期', '2026-02-30'],
    ['格式不對', '2026/12/01'],
    ['陣列', ['2026-12-01']],
    ['數字', 20261201],
  ])('dateParam %s：用台北的今天', (_label, value) => {
    expect(dateParam(value)).toBe('2026-12-21')
  })

  it('monthParam：YYYY-MM 照用', () => {
    expect(monthParam('2026-01')).toBe('2026-01')
    expect(monthParam('2026-12')).toBe('2026-12')
  })

  it.each([
    ['沒帶', undefined],
    ['13 月', '2026-13'],
    ['0 月', '2026-00'],
    ['月份一位', '2026-1'],
    ['帶日期', '2026-12-01'],
  ])('monthParam %s：用台北的這個月', (_label, value) => {
    expect(monthParam(value)).toBe('2026-12')
  })
})

describe('日期計算', () => {
  it.each([
    ['2026-12-21', '2026-12-22'],
    ['2026-12-31', '2027-01-01'],
    ['2028-02-28', '2028-02-29'],
    ['2027-02-28', '2027-03-01'],
  ])('nextDate %s → %s', (date, expected) => {
    expect(nextDate(date)).toBe(expected)
  })

  it.each([
    ['2026-11', '2026-12-01'],
    ['2026-12', '2027-01-01'],
    ['2026-01', '2026-02-01'],
  ])('nextMonthStart %s → %s', (month, expected) => {
    expect(nextMonthStart(month)).toBe(expected)
  })

  it('taipeiStart：台北那天 00:00', () => {
    expect(taipeiStart('2026-12-21')).toBe('2026-12-21T00:00:00+08:00')
    expect(Date.parse(taipeiStart('2026-12-21'))).toBe(Date.parse('2026-12-20T16:00:00Z'))
  })

  it('dayRange：當天 00:00 到隔天 00:00（不含）', () => {
    expect(dayRange('2026-12-31')).toEqual({ from: '2026-12-31T00:00:00+08:00', to: '2027-01-01T00:00:00+08:00' })
  })

  it('monthRange：當月 1 日到下個月 1 日，跨年也對', () => {
    expect(monthRange('2026-12')).toEqual({
      from: '2026-12-01T00:00:00+08:00', to: '2027-01-01T00:00:00+08:00', firstDate: '2026-12-01', endDate: '2027-01-01',
    })
  })
})

describe('customerLabel 後台列表上的顧客名字', () => {
  it('遮罩', () => {
    expect(customerLabel({ name: '王小明' })).toBe('王＊明')
  })

  it.each([
    ['帳號已刪除', { name: '王小明', deleted_at: '2026-12-01T00:00:00Z' }],
    ['姓名清掉了', { name: null }],
    ['姓名是空字串', { name: '' }],
    ['沒有這個人', null],
    ['undefined', undefined],
  ])('%s：已刪除帳號', (_label, user) => {
    expect(customerLabel(user)).toBe('已刪除帳號')
  })
})
