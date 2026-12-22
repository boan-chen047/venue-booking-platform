import { describe, expect, it } from 'vitest'
import { oneMonthLaterTaipei } from '../../../steps/support/dates'

// 規則來源：02「同一個月未付款 3 次，禁約到一個月後的同一天、同一時間」、migration 019
// 「同一天」照台灣時間算；測試步驟用這個函式算預期的禁約到期日，跟資料庫的算法要一樣
const at = (s: string) => new Date(s)

describe('oneMonthLaterTaipei 禁約到期日（台灣時間加一個月）', () => {
  it('台灣每月 1 日凌晨（UTC 還是上個月）：到下個月 1 日，不會少一天', () => {
    expect(oneMonthLaterTaipei(at('2026-12-01T01:20:00+08:00'))).toEqual(at('2027-01-01T01:20:00+08:00'))
    expect(oneMonthLaterTaipei(at('2026-03-01T07:59:59+08:00'))).toEqual(at('2026-04-01T07:59:59+08:00'))
  })

  it('一般時間：下個月同一天同一時間，跨年也一樣', () => {
    expect(oneMonthLaterTaipei(at('2026-11-30T23:30:00+08:00'))).toEqual(at('2026-12-30T23:30:00+08:00'))
    expect(oneMonthLaterTaipei(at('2026-12-15T12:00:00+08:00'))).toEqual(at('2027-01-15T12:00:00+08:00'))
  })

  it('下個月沒有同一天：取最後一天（跟 PostgreSQL 一樣），不會跑到再下個月', () => {
    expect(oneMonthLaterTaipei(at('2026-01-31T10:00:00+08:00'))).toEqual(at('2026-02-28T10:00:00+08:00'))
    // 1/31 凌晨（UTC 還是 1/30）：舊算法會跑到 3/01
    expect(oneMonthLaterTaipei(at('2026-01-31T01:20:00+08:00'))).toEqual(at('2026-02-28T01:20:00+08:00'))
    expect(oneMonthLaterTaipei(at('2028-01-31T10:00:00+08:00'))).toEqual(at('2028-02-29T10:00:00+08:00'))
    expect(oneMonthLaterTaipei(at('2026-08-31T00:30:00+08:00'))).toEqual(at('2026-09-30T00:30:00+08:00'))
  })
})
