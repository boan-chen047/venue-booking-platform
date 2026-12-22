import { describe, expect, it } from 'vitest'
import { daysInMonth, inPeriod, parsePeriod, parsePeriodFilter, paymentMethodText, periodDates, periodOverlaps, periodRange, periodText, receiptKeyword } from '#shared/utils/period'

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

describe('receiptKeyword 打的是不是收據編號、要拿什麼去找', () => {
  it('付款收據 R、退款收據 F，打完整或一部分都算', () => {
    expect(receiptKeyword('R20261106-0001')).toBe('R20261106-0001')
    expect(receiptKeyword('F20261106')).toBe('F20261106')
    expect(receiptKeyword(' r2026 ')).toBe('R2026')
  })

  // 12/22 使用者要求每一頁都是模糊搜尋：寫法不一樣也要找得到
  it('全形、小寫、有空白、少打連字號：換成資料庫裡的寫法', () => {
    expect(receiptKeyword('Ｒ２０２６１１０６－０００１')).toBe('R20261106-0001')
    expect(receiptKeyword('f20261106 0001')).toBe('F20261106-0001')
    expect(receiptKeyword('R2026110600')).toBe('R20261106-00')
  })

  it('姓名、只有一個字母、只有數字、萬用字元都不算', () => {
    for (const q of ['小明', 'R', 'Rose', '20261106', 'R2026%', '']) expect(receiptKeyword(q)).toBeNull()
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

describe('parsePeriodFilter 查詢列的期間設定（12/22）', () => {
  const TODAY = '2026-12-22'

  it('預設跟 parsePeriod 一樣：沒帶年是這個月', () => {
    expect(parsePeriodFilter({}, TODAY)).toEqual({ year: '2026', month: '12', day: null })
    expect(parsePeriodFilter({ y: '2026', m: '11', d: '06' }, TODAY)).toEqual({ year: '2026', month: '11', day: '06' })
  })

  it('只到月：網址上的日不算數；只到年：月、日都不算數', () => {
    expect(parsePeriodFilter({ y: '2026', m: '11', d: '06' }, TODAY, { finest: 'month' })).toEqual({ year: '2026', month: '11', day: null })
    expect(parsePeriodFilter({ y: '2026', m: '11', d: '06' }, TODAY, { finest: 'year' })).toEqual({ year: '2026', month: null, day: null })
    expect(parsePeriodFilter({}, TODAY, { finest: 'year' })).toEqual({ year: '2026', month: null, day: null })
  })

  it('有「全部」：y=all 是全部（null）；defaultAll 時沒帶年也是全部', () => {
    expect(parsePeriodFilter({ y: 'all' }, TODAY, { allowAll: true })).toBeNull()
    expect(parsePeriodFilter({}, TODAY, { allowAll: true })).toEqual({ year: '2026', month: '12', day: null })
    expect(parsePeriodFilter({}, TODAY, { allowAll: true, defaultAll: true })).toBeNull()
    expect(parsePeriodFilter({ y: '2026' }, TODAY, { allowAll: true, defaultAll: true })).toEqual({ year: '2026', month: null, day: null })
  })

  it('沒開「全部」的頁面，網址帶 y=all 當成沒填（這個月）', () => {
    expect(parsePeriodFilter({ y: 'all' }, TODAY)).toEqual({ year: '2026', month: '12', day: null })
  })

  it('periodText(null) 是「全部期間」', () => {
    expect(periodText(null)).toBe('全部期間')
  })
})

describe('periodOverlaps 一段日期跟期間有沒有重疊（公告的顯示期間）', () => {
  const nov = { year: '2026', month: '11', day: null }
  it('部分重疊、整段包住、剛好碰到頭尾都算', () => {
    expect(periodOverlaps(nov, '2026-10-25', '2026-11-01')).toBe(true)
    expect(periodOverlaps(nov, '2026-11-30', '2026-12-05')).toBe(true)
    expect(periodOverlaps(nov, '2026-10-01', '2027-01-01')).toBe(true)
    expect(periodOverlaps({ year: '2026', month: '11', day: '06' }, '2026-11-06', '2026-11-06')).toBe(true)
  })
  it('完全在前面、後面的不算；全部（null）一律算', () => {
    expect(periodOverlaps(nov, '2026-10-01', '2026-10-31')).toBe(false)
    expect(periodOverlaps(nov, '2026-12-01', '2026-12-05')).toBe(false)
    expect(periodOverlaps(null, '2020-01-01', '2020-01-02')).toBe(true)
  })
})

describe('inPeriod 時間點在不在期間裡（台北時間）', () => {
  const day = { year: '2026', month: '11', day: '06' }
  it('台北 00:00 算當天、23:59 也算，隔天 00:00 不算', () => {
    expect(inPeriod(day, '2026-11-05T16:00:00Z')).toBe(true)
    expect(inPeriod(day, '2026-11-06T15:59:59Z')).toBe(true)
    expect(inPeriod(day, '2026-11-06T16:00:00Z')).toBe(false)
    expect(inPeriod(day, '2026-11-05T15:59:59Z')).toBe(false)
    expect(inPeriod(null, '2000-01-01T00:00:00Z')).toBe(true)
  })
})

describe('daysInMonth 一個月有幾天', () => {
  it.each([
    ['2026', '01', 31],
    ['2026', '02', 28],
    ['2028', '02', 29],
    ['2100', '02', 28],
    ['2000', '02', 29],
    ['2026', '04', 30],
    ['2026', '12', 31],
  ])('%s-%s → %i', (y, m, expected) => {
    expect(daysInMonth(y, m)).toBe(expected)
  })
})
