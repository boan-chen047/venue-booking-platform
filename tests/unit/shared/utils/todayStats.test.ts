import { describe, expect, it } from 'vitest'
import { countOpenSlots, peakWindow } from '#shared/utils/todayStats'
import type { OccupiedSlot } from '#shared/utils/slotStatus'

// 規則來源：12/06 改版，首頁大標旁的「今日場況」用真的資料（使用者決定）

describe('peakWindow 熱門時段（最多預約的連續 3 小時）', () => {
  it('沒有預約：不顯示', () => {
    expect(peakWindow([])).toBeNull()
  })

  it('取加總最多的那一段', () => {
    // 19、20 點最多，18–21 和 19–22 一樣多時取比較早的
    expect(peakWindow([18, 19, 19, 20, 20, 21, 9])).toEqual({ start: 18, end: 21 })
  })

  it('只有一筆：從那一點開始往前取能涵蓋它的最早一段', () => {
    expect(peakWindow([10])).toEqual({ start: 8, end: 11 })
  })

  it('不會超出一天（23 點的預約）', () => {
    expect(peakWindow([23, 23, 22])).toEqual({ start: 21, end: 24 })
  })
})

describe('countOpenSlots 今天還能預約的時段數', () => {
  // 2026-12-06 台北 14:50（UTC 06:50）：15:00 已過截止（14:45），16:00 起還能訂
  const now = new Date('2026-12-06T06:50:00Z')
  const date = '2026-12-06'
  const row = (hour: number, status: string, expires = '2026-12-06T07:00:00Z'): OccupiedSlot =>
    ({ hour, closure_id: null, booking: { status, expires_at: expires, user_id: 1 } })

  it('只算還沒過截止、沒被占用的整點', () => {
    const venues = [{ id: 1, range: { open: 9, close: 21 } }] // 16～20 點共 5 個還能訂
    const occupied = new Map([[1, new Map([[16, row(16, 'paid')], [17, row(17, 'pending')]])]])
    expect(countOpenSlots(date, venues, occupied, now)).toBe(3)
  })

  it('暫停開放不算；保留過期還沒釋放的算空閒', () => {
    const venues = [{ id: 1, range: { open: 16, close: 19 } }, { id: 2, range: { open: 18, close: 20 } }]
    const occupied = new Map([
      [1, new Map<number, OccupiedSlot>([[16, { hour: 16, closure_id: 5, booking: null }], [17, row(17, 'pending', '2026-12-06T05:00:00Z')]])],
    ])
    // 場地 1：16 暫停、17 過期保留算空、18 空 → 2；場地 2：18、19 → 2
    expect(countOpenSlots(date, venues, occupied, now)).toBe(4)
  })
})
