import { describe, expect, it } from 'vitest'
import { compareBookings, displayStatus, sectionOf, sessionEnd, type SectionInput } from '#shared/utils/bookingSection'

// 情境討論 B3 的例子：現在是 2026/11/06 19:30（台北）
const NOW = new Date('2026-11-06T19:30:00+08:00')
const b = (over: Partial<SectionInput>): SectionInput =>
  ({ status: 'paid', date: '2026-11-10', start_hour: 18, hours: 1, expires_at: '2026-11-06T19:40:00+08:00', ...over })

describe('sessionEnd：場次結束的那一刻', () => {
  it('11/06 19:00 起 1 小時，20:00（台北）結束', () => {
    expect(sessionEnd({ date: '2026-11-06', start_hour: 19, hours: 1 }).toISOString()).toBe('2026-11-06T12:00:00.000Z')
  })

  it('跨過午夜也算得對：用小時加，不靠日期字串', () => {
    expect(sessionEnd({ date: '2026-11-06', start_hour: 22, hours: 3 }).toISOString()).toBe('2026-11-06T17:00:00.000Z')
  })
})

describe('displayStatus＋sectionOf：放哪一區（B3；12/07 起只放成立的預約，其他是 null＝不放）', () => {
  const where = (over: Partial<SectionInput>, now = NOW) => {
    const status = displayStatus(b(over), now)
    return [status, sectionOf(status)]
  }

  it('已付款、場次還沒到 → 正在進行', () => {
    expect(where({})).toEqual(['paid', 'active'])
  })

  it('已付款、場次已經結束 → 已完成', () => {
    expect(where({ date: '2026-11-03' })).toEqual(['done', 'done'])
  })

  it('19:00～20:00 的場次，19:30 正在打 → 還在正在進行', () => {
    expect(where({ date: '2026-11-06', start_hour: 19 })).toEqual(['paid', 'active'])
  })

  it('同一場，20:00 整結束 → 移到已完成', () => {
    expect(where({ date: '2026-11-06', start_hour: 19 }, new Date('2026-11-06T20:00:00+08:00'))).toEqual(['done', 'done'])
  })

  it('待付款（還在期限內）→ 不放，在付／退款', () => {
    expect(where({ status: 'pending' })).toEqual(['pending', null])
  })

  it('待付款過了期限、排程還沒處理 → 以時間為準算已失效，不放', () => {
    expect(where({ status: 'pending', expires_at: '2026-11-06T19:30:00+08:00' })).toEqual(['expired', null])
  })

  it('已失效、已取消 → 不放（有退款的在付／退款，沒付款的哪裡都不列）', () => {
    expect(where({ status: 'expired' })).toEqual(['expired', null])
    expect(where({ status: 'cancelled' })).toEqual(['cancelled', null])
  })

  it('付款確認中不看 15 分鐘的期限，也不放（在付／退款）', () => {
    expect(where({ status: 'payment_confirming', expires_at: '2026-11-06T19:00:00+08:00' })).toEqual(['payment_confirming', null])
  })

  it('取消中、待退款：場次時間過了也不會變成已完成，不放（在付／退款）', () => {
    expect(where({ status: 'cancelling', date: '2026-11-03' })).toEqual(['cancelling', null])
    expect(where({ status: 'refund_pending', date: '2026-11-03' })).toEqual(['refund_pending', null])
  })
})

describe('compareBookings：排序（B3-Q1）', () => {
  const rows = [
    { id: 1, date: '2026-11-12', start_hour: 10 },
    { id: 2, date: '2026-11-10', start_hour: 18 },
    { id: 3, date: '2026-11-10', start_hour: 9 },
    { id: 4, date: '2026-11-10', start_hour: 9 },
  ]

  it('正在進行：場次時間由近到遠，同一時間照編號', () => {
    expect([...rows].sort(compareBookings('active')).map(r => r.id)).toEqual([3, 4, 2, 1])
  })

  it('已完成：由新到舊', () => {
    expect([...rows].sort(compareBookings('done')).map(r => r.id)).toEqual([1, 2, 4, 3])
  })
})
