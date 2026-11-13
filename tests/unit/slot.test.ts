import { describe, expect, it } from 'vitest'
import { defaultSlot, bookableHours, maxHours, dateOptions, formatSlotDate } from '#shared/utils/slot'

// 規則來源：02 選擇器、功能清單 B1-Q1、B2（最晚開場前 15 分鐘，剛好 15 分鐘整還可以，多一秒就不行）
// 「14:20 顯示 15:00，14:46 已過 15:00 場的截止時間（14:45）就顯示 16:00，已過營業時間就顯示明天第一個時段」
// 營業 09:00–21:00，最後一個時段 20:00。時間一律用台北時間。
const at = (iso: string) => new Date(`${iso}+08:00`)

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
