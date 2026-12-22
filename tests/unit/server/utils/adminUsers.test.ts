import { describe, expect, it } from 'vitest'
import { deletionDate, userState } from '../../../../server/utils/adminUsers'

// 會員在後台顯示的狀態（server/utils/adminUsers.ts）：列表和單筆共用。
// 優先順序：已刪除 → 刪除申請中 → 停權 → 禁約 → 正常。

// 台北 2026-12-21 01:30（UTC 還是 12/20）
const NOW = Date.parse('2026-12-20T17:30:00.000Z')

describe('後台會員的刪除狀態', () => {
  const base = { deleted_at: null, deletion_requested_at: null, suspended_at: null, banned_until: null }

  it('刪除申請中：狀態是 deleting，日期是預定刪除的台灣日期', () => {
    const u = { ...base, deletion_requested_at: '2026-11-06T02:00:00Z' }
    expect(userState(u)).toBe('deleting')
    expect(deletionDate(u)).toBe('2026-12-06')
  })

  it('已刪除：狀態是 deleted，日期是刪除的時間；停權、禁約中刪除也一樣顯示已刪除', () => {
    const u = { ...base, deletion_requested_at: '2026-11-06T02:00:00Z', deleted_at: '2026-12-05T16:05:00Z', suspended_at: '2026-11-01T00:00:00Z' }
    expect(userState(u)).toBe('deleted')
    expect(deletionDate(u)).toBe('2026-12-05T16:05:00.000Z')
  })

  it('刪除申請中又被停權：先顯示刪除申請中', () => {
    expect(userState({ ...base, deletion_requested_at: '2026-11-06T02:00:00Z', suspended_at: '2026-11-07T00:00:00Z' })).toBe('deleting')
  })
})

describe('userState 會員在後台顯示的狀態', () => {
  const base = { deleted_at: null, deletion_requested_at: null, suspended_at: null, banned_until: null }

  it('什麼都沒有：正常', () => {
    expect(userState(base, NOW)).toBe('normal')
  })

  it('停權', () => {
    expect(userState({ ...base, suspended_at: '2026-12-01T00:00:00Z' }, NOW)).toBe('suspended')
  })

  it('停權又禁約：先顯示停權', () => {
    expect(userState({ ...base, suspended_at: '2026-12-01T00:00:00Z', banned_until: '2027-01-01T00:00:00Z' }, NOW)).toBe('suspended')
  })

  it('禁約到期前 1 毫秒：禁約中；到期那一刻：正常', () => {
    const until = new Date(NOW + 1).toISOString()
    expect(userState({ ...base, banned_until: until }, NOW)).toBe('banned')
    expect(userState({ ...base, banned_until: new Date(NOW).toISOString() }, NOW)).toBe('normal')
  })

  it('禁約已經過期：正常', () => {
    expect(userState({ ...base, banned_until: '2026-12-01T00:00:00Z' }, NOW)).toBe('normal')
  })
})

describe('deletionDate', () => {
  it('沒有刪除也沒有申請：null', () => {
    expect(deletionDate({ deleted_at: null, deletion_requested_at: null, suspended_at: null, banned_until: null })).toBeNull()
  })
})
