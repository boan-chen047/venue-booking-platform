import { describe, expect, it } from 'vitest'
import {
  bookableHours,
  canCancelPaid,
  dateOptions,
  DEFAULT_RANGE,
  defaultSlot,
  distinctRanges,
  formatHour,
  formatSlotDate,
  hasStarted,
  isBookable,
  isWithinHours,
  maxHours,
  overlapHours,
  todayTaipei,
  venueRange,
  taipeiDateTime,
} from '#shared/utils/slot'

// 規則來源：02 選擇器、功能清單 B1-Q1、B2（最晚開場前 15 分鐘，剛好 15 分鐘整還可以，多一秒就不行）
// 「14:20 顯示 15:00，14:46 已過 15:00 場的截止時間（14:45）就顯示 16:00，已過營業時間就顯示明天第一個時段」
// 營業 09:00–21:00，最後一個時段 20:00。時間一律用台北時間。
const at = (iso: string) => new Date(`${iso}+08:00`)
/** 直接給 UTC 時間（測邊界時比較清楚是哪一毫秒） */
const utc = (iso: string) => new Date(iso)

describe('defaultSlot 下一個還能預約的時段', () => {
  it.each([
    ['2026-11-08T14:20', '2026-11-08', 15],
    ['2026-11-08T14:45:00', '2026-11-08', 15], // 剛好 15 分鐘整還可以（B2）
    ['2026-11-08T14:45:01', '2026-11-08', 16], // 多一秒就不行
    ['2026-11-08T14:46', '2026-11-08', 16],
    ['2026-11-08T07:00', '2026-11-08', 9],  // 還沒開門：今天第一個時段
    ['2026-11-08T19:44', '2026-11-08', 20],
    ['2026-11-08T19:45:01', '2026-11-09', 9],  // 最後一場也過了截止：明天第一個時段
    ['2026-11-08T23:30', '2026-11-09', 9],
    ['2026-11-30T22:00', '2026-12-01', 9],  // 跨月
  ])('%s → %s %i:00', (now, date, hour) => {
    expect(defaultSlot(at(now))).toEqual({ date, hour, hours: 1 })
  })
})

describe('bookableHours 可以選的開始時間', () => {
  it('今天只列還沒過截止時間的', () => {
    expect(bookableHours('2026-11-08', at('2026-11-08T17:50'))).toEqual([19, 20])
  })
  it('其他天列整天 09～20', () => {
    expect(bookableHours('2026-11-09', at('2026-11-08T17:50'))).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20])
  })
})

describe('maxHours 最多能選幾小時', () => {
  it.each([[15, 3], [18, 3], [19, 2], [20, 1]])('%i:00 開始最多 %i 小時（21:00 關門）', (hour, max) => {
    expect(maxHours(hour)).toBe(max)
  })
})

describe('dateOptions 日期選項', () => {
  it('今天起 30 天（含今天）', () => {
    const a = dateOptions(at('2026-11-08T10:00'))
    expect(a).toHaveLength(30)
    expect(a[0]).toBe('2026-11-08')
    expect(a[29]).toBe('2026-12-07')
  })

  it('今天最後一場過了截止：不列今天，但最後一天還是今天起第 30 天，不會提早開放第 31 天', () => {
    const b = dateOptions(at('2026-11-08T20:46'))
    expect(b[0]).toBe('2026-11-09')
    expect(b.at(-1)).toBe('2026-12-07')
    expect(b).toHaveLength(29)
  })

  it('過了午夜才多開放一天', () => {
    expect(dateOptions(at('2026-11-08T23:59:59')).at(-1)).toBe('2026-12-07')
    expect(dateOptions(at('2026-11-09T00:00:00')).at(-1)).toBe('2026-12-08')
  })
})

describe('formatSlotDate 日期顯示', () => {
  it('月/日（星期）', () => {
    expect(formatSlotDate('2026-11-08')).toBe('11/08（日）')
    expect(formatSlotDate('2026-11-14')).toBe('11/14（六）')
  })
})

describe('canCancelPaid 已付款的預約能不能取消（C2 R2）', () => {
  it('11/06 取消 11/10 18:00 → 可以', () => {
    expect(canCancelPaid('2026-11-10', 18, at('2026-11-06T14:00:00'))).toBe(true)
  })
  it('11/10 17:45:00 → 可以（剛好 15 分鐘整）', () => {
    expect(canCancelPaid('2026-11-10', 18, at('2026-11-10T17:45:00'))).toBe(true)
  })
  it('11/10 17:45:01 → 不行', () => {
    expect(canCancelPaid('2026-11-10', 18, at('2026-11-10T17:45:01'))).toBe(false)
  })
  it('已經開場 → 不行', () => {
    expect(canCancelPaid('2026-11-10', 18, at('2026-11-10T18:20:00'))).toBe(false)
  })
})

describe('isBookable 預約截止（開場前 15 分鐘）', () => {
  it('17:45:00 整還可以', () => {
    expect(isBookable('2026-12-21', 18, utc('2026-12-21T09:45:00.000Z'))).toBe(true)
  })

  it('17:45:00.001 就不行（多 1 毫秒）', () => {
    expect(isBookable('2026-12-21', 18, utc('2026-12-21T09:45:00.001Z'))).toBe(false)
  })

  it('前一天晚上：可以', () => {
    expect(isBookable('2026-12-21', 9, utc('2026-12-20T15:59:59.000Z'))).toBe(true)
  })

  it('台北 00 點的場次，截止是前一天 23:45', () => {
    expect(isBookable('2026-12-21', 0, utc('2026-12-20T15:45:00.000Z'))).toBe(true)
    expect(isBookable('2026-12-21', 0, utc('2026-12-20T15:45:01.000Z'))).toBe(false)
  })
})

describe('hasStarted 時段開始了沒', () => {
  it('開場前 1 毫秒：還沒', () => {
    expect(hasStarted('2026-12-21', 18, utc('2026-12-21T09:59:59.999Z'))).toBe(false)
  })

  it('開場那一刻：開始了', () => {
    expect(hasStarted('2026-12-21', 18, utc('2026-12-21T10:00:00.000Z'))).toBe(true)
  })

  it('過了截止但還沒開場：還沒開始（畫面顯示「已過截止」不是「已過」）', () => {
    const now = utc('2026-12-21T09:50:00.000Z')
    expect(isBookable('2026-12-21', 18, now)).toBe(false)
    expect(hasStarted('2026-12-21', 18, now)).toBe(false)
  })
})

describe('todayTaipei 台北的今天', () => {
  it.each([
    ['2026-12-20T15:59:59.999Z', '2026-12-20'],
    ['2026-12-20T16:00:00.000Z', '2026-12-21'],
    ['2026-12-31T16:00:00.000Z', '2027-01-01'],
  ])('%s → %s', (iso, expected) => {
    expect(todayTaipei(utc(iso))).toBe(expected)
  })
})

describe('overlapHours 兩段時間重疊幾小時', () => {
  it.each([
    [10, 12, 9, 21, 2, '完全在開放時間內'],
    [7, 11, 9, 21, 2, '開始在開門前'],
    [20, 23, 9, 21, 1, '結束在關門後'],
    [5, 9, 9, 21, 0, '剛好在開門時結束'],
    [21, 23, 9, 21, 0, '剛好在關門時開始'],
    [0, 24, 9, 21, 12, '整天'],
    [5, 7, 9, 21, 0, '完全不重疊（不會是負的）'],
  ])('[%i, %i) 和 [%i, %i) → %i（%s）', (start, end, open, close, expected) => {
    expect(overlapHours(start, end, open, close)).toBe(expected)
  })
})

describe('isWithinHours 整段都在開放時間內', () => {
  const range = { open: 9, close: 21 }
  it.each([
    [9, 3, true],
    [18, 3, true],
    [19, 3, false],
    [8, 2, false],
    [20, 1, true],
    [21, 1, false],
  ])('%i 點開始 %i 小時 → %s', (hour, hours, expected) => {
    expect(isWithinHours(hour, hours, range)).toBe(expected)
  })
})

describe('venueRange、distinctRanges 開放時間', () => {
  it('venueRange：資料表的欄位換成 { open, close }', () => {
    expect(venueRange({ open_hour: 8, close_hour: 22 })).toEqual({ open: 8, close: 22 })
  })

  it('distinctRanges：去掉重複，照開門、關門時間排序', () => {
    expect(distinctRanges([
      { open: 9, close: 21 },
      { open: 8, close: 22 },
      { open: 9, close: 21 },
      { open: 9, close: 18 },
    ])).toEqual([{ open: 8, close: 22 }, { open: 9, close: 18 }, { open: 9, close: 21 }])
  })

  it('distinctRanges：沒有場地時用預設的 09～21', () => {
    expect(distinctRanges([])).toEqual([DEFAULT_RANGE])
    expect(DEFAULT_RANGE).toEqual({ open: 9, close: 21 })
  })
})

describe('formatHour', () => {
  it.each([[0, '00:00'], [9, '09:00'], [18, '18:00'], [24, '24:00']])('%i → %s', (hour, expected) => {
    expect(formatHour(hour)).toBe(expected)
  })
})

describe('taipeiDateTime 台灣時間「2026/12/06 14:15」', () => {
  it.each([
    ['2026-12-06T06:15:00Z', '2026/12/06 14:15'],
    ['2026-12-31T16:00:00Z', '2027/01/01 00:00'], // 半夜是 00，不是 24
    ['2026-12-31T15:59:59+00:00', '2026/12/31 23:59'],
  ])('%s → %s', (iso, text) => {
    expect(taipeiDateTime(iso)).toBe(text)
  })

  // 12/22：Node 24.24 的 toLocaleString('zh-TW') 日期和時間中間不是一般空白，GitHub Actions 失敗過
  it('只有數字、斜線、冒號和一個一般空白', () => {
    expect(taipeiDateTime('2026-12-06T06:15:00Z')).toMatch(/^[0-9/]{10} [0-9:]{5}$/)
  })
})
