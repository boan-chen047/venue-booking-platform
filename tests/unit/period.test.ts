import { describe, expect, it } from 'vitest'
import { isReceiptQuery, parsePeriod, paymentMethodText, periodDates, periodRange, periodText } from '#shared/utils/period'

// 規則來源：第 10 週《情境與畫面確認》畫面六（12/10 需求方確認）：年、月、日分開填，小的可以不填、大的不能不填；
// 付款記錄也用同一套（決策紀錄 12/10）。

const TODAY = '2026-11-06'

describe('parsePeriod 網址上的年月日', () => {
  it('沒帶年：這個月', () => {
    expect(parsePeriod({}, TODAY)).toEqual({ year: '2026', month: '11', day: null })
  })

  it('只填年：整年', () => {
    expect(parsePeriod({ y: '2026' }, TODAY)).toEqual({ year: '2026', month: null, day: null })
  })

  it('年、月：整個月；月份補成兩位數', () => {
    expect(parsePeriod({ y: '2026', m: '3' }, TODAY)).toEqual({ year: '2026', month: '03', day: null })
  })

  it('三個都填：那一天', () => {
    expect(parsePeriod({ y: '2026', m: '11', d: '6' }, TODAY)).toEqual({ year: '2026', month: '11', day: '06' })
  })

  it('沒填月，日不算數', () => {
    expect(parsePeriod({ y: '2026', d: '6' }, TODAY)).toEqual({ year: '2026', month: null, day: null })
  })

  it('不存在的日期不算數（2/30、平年 2/29）', () => {
    expect(parsePeriod({ y: '2026', m: '2', d: '30' }, TODAY).day).toBeNull()
    expect(parsePeriod({ y: '2027', m: '2', d: '29' }, TODAY).day).toBeNull()
    expect(parsePeriod({ y: '2028', m: '2', d: '29' }, TODAY).day).toBe('29')
  })

  it('格式不對的月份當成沒填，年份不對就回到這個月', () => {
    expect(parsePeriod({ y: '2026', m: '13' }, TODAY)).toEqual({ year: '2026', month: null, day: null })
    expect(parsePeriod({ y: 'abc', m: '5' }, TODAY)).toEqual({ year: '2026', month: '11', day: null })
    expect(parsePeriod({ y: ['2026'] }, TODAY)).toEqual({ year: '2026', month: '11', day: null })
  })
})

describe('periodDates / periodRange 查詢範圍', () => {
  it('整年', () => {
    expect(periodDates({ year: '2026', month: null, day: null })).toEqual({ firstDate: '2026-01-01', endDate: '2027-01-01' })
  })

  it('12 月跨年', () => {
    expect(periodDates({ year: '2026', month: '12', day: null })).toEqual({ firstDate: '2026-12-01', endDate: '2027-01-01' })
  })

  it('月底那一天，隔天是下個月 1 日', () => {
    expect(periodDates({ year: '2026', month: '11', day: '30' })).toEqual({ firstDate: '2026-11-30', endDate: '2026-12-01' })
    expect(periodDates({ year: '2026', month: '12', day: '31' })).toEqual({ firstDate: '2026-12-31', endDate: '2027-01-01' })
  })

  it('時間範圍照台北時間 00:00', () => {
    expect(periodRange({ year: '2026', month: '11', day: null })).toEqual({ from: '2026-11-01T00:00:00+08:00', to: '2026-12-01T00:00:00+08:00' })
  })
})

describe('periodText', () => {
  it('寫到填了的那一格', () => {
    expect(periodText({ year: '2026', month: null, day: null })).toBe('2026 年')
    expect(periodText({ year: '2026', month: '03', day: null })).toBe('2026 年 3 月')
    expect(periodText({ year: '2026', month: '11', day: '06' })).toBe('2026 年 11 月 6 日')
  })
})

describe('isReceiptQuery 打的是不是收據編號', () => {
  it('付款收據 R、退款收據 F，打完整或一部分都算', () => {
    expect(isReceiptQuery('R20261106-0001')).toBe(true)
    expect(isReceiptQuery('F20261106')).toBe(true)
    expect(isReceiptQuery(' r2026 ')).toBe(true)
  })

  it('姓名、只有一個字母不算', () => {
    expect(isReceiptQuery('小明')).toBe(false)
    expect(isReceiptQuery('R')).toBe(false)
    expect(isReceiptQuery('Rose')).toBe(false)
  })
})

describe('paymentMethodText 付款方式', () => {
  it('綠界的信用卡代碼寫成「信用卡」', () => {
    expect(paymentMethodText('Credit_CreditCard')).toBe('信用卡')
  })

  it('還沒付款（沒有代碼）是 null', () => {
    expect(paymentMethodText(null)).toBeNull()
    expect(paymentMethodText('')).toBeNull()
  })

  it('其他方式照類別寫，不認得的照原樣', () => {
    expect(paymentMethodText('ATM_TAISHIN')).toBe('ATM 轉帳')
    expect(paymentMethodText('WebATM_TAISHIN')).toBe('網路 ATM')
    expect(paymentMethodText('Foo')).toBe('Foo')
  })
})
