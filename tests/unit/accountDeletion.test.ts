import { describe, expect, it } from 'vitest'
import { DELETION_GRACE_DAYS, deletionDueDate, OPEN_ITEM_LABEL, openItemText } from '#shared/utils/accountDeletion'
import { deletionDate, userState } from '../../server/utils/adminUsers'
import type { OpenItemState } from '#shared/types/me'

describe('openItemText：要先處理的項目（A2 規則 1 的「顯示」欄）', () => {
  it.each<[OpenItemState, string]>([
    ['pending', '待付款'],
    ['payment_confirming', '付款確認中'],
    ['paid', '已付款'],
    ['refund_processing', '退款處理中'],
    ['refund_confirming', '退款確認中'],
    ['refund_failed', '退款失敗'],
    ['refund_pending', '待退款'],
  ])('%s 顯示成「A 羽球場 11/10 18:00（%s）」', (state, label) => {
    expect(openItemText({ venue_name: 'A 羽球場', date: '2026-11-10', start_hour: 18, state })).toBe(`A 羽球場 11/10 18:00（${label}）`)
  })

  it('每一種狀態都有中文', () => {
    expect(Object.values(OPEN_ITEM_LABEL).every(Boolean)).toBe(true)
    expect(Object.keys(OPEN_ITEM_LABEL)).toHaveLength(7)
  })

  it('早上的場次補零：9 點是 09:00', () => {
    expect(openItemText({ venue_name: 'B 桌球室', date: '2026-01-05', start_hour: 9, state: 'paid' })).toBe('B 桌球室 01/05 09:00（已付款）')
  })
})

describe('deletionDueDate：申請那天的台灣日期加 30 天', () => {
  it('反悔期是 30 天', () => {
    expect(DELETION_GRACE_DAYS).toBe(30)
  })

  it.each([
    // 情境：11/06 10:00 申請，預定 12/06 刪除
    ['2026-11-06T02:00:00Z', '2026-12-06'],
    // 台灣 11/06 00:30（UTC 還是 11/05）：照台灣日期算，還是 12/06
    ['2026-11-05T16:30:00Z', '2026-12-06'],
    // 台灣 11/05 23:59
    ['2026-11-05T15:59:00Z', '2026-12-05'],
    // 跨年、大小月
    ['2026-12-15T04:00:00Z', '2027-01-14'],
    ['2027-01-31T04:00:00Z', '2027-03-02'],
  ])('%s 申請 → %s 刪除', (requested, due) => {
    expect(deletionDueDate(requested)).toBe(due)
  })
})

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
