import { describe, expect, it } from 'vitest'
import { hasLateReturnChecking, isLateReturnChecking, lateReturnAdminStatus, type PaymentCheckFields } from '#shared/utils/latePayment'

const returnedPending: PaymentCheckFields = {
  status: 'pending',
  returned_at: '2026-11-10T10:16:00+08:00',
  query_count: 0,
}

const excluded = [
  { reason: '期限剛過，但預約原始狀態仍是待付款', bookingStatus: 'pending', payment: returnedPending },
  { reason: '預約還在一般付款確認中', bookingStatus: 'payment_confirming', payment: returnedPending },
  { reason: '付款已成功', bookingStatus: 'expired', payment: { ...returnedPending, status: 'paid' } },
  { reason: '付款已失敗', bookingStatus: 'expired', payment: { ...returnedPending, status: 'failed' } },
  { reason: '顧客沒有被導回', bookingStatus: 'expired', payment: { ...returnedPending, returned_at: null } },
]

describe('isLateReturnChecking：預約已失效，被導回後仍在確認付款', () => {
  it.each([0, 1])('只查過 %i 次，仍在確認', (queryCount) => {
    expect(isLateReturnChecking('expired', { ...returnedPending, query_count: queryCount })).toBe(true)
  })

  it.each([2, 3])('已查過 %i 次，結束確認', (queryCount) => {
    expect(isLateReturnChecking('expired', { ...returnedPending, query_count: queryCount })).toBe(false)
  })

  it.each(excluded)('$reason，沒有進入晚到付款確認', ({ bookingStatus, payment }) => {
    expect(isLateReturnChecking(bookingStatus, payment)).toBe(false)
  })
})

describe('hasLateReturnChecking：同一筆付款必須符合所有條件', () => {
  it('第一筆有導回但已查滿，第二筆沒有導回但還沒查，整筆預約不算確認中', () => {
    expect(hasLateReturnChecking('expired', [
      { ...returnedPending, query_count: 2 },
      { ...returnedPending, returned_at: null },
    ])).toBe(false)
  })

  it('第二筆付款符合條件時，整筆預約仍在確認', () => {
    expect(hasLateReturnChecking('expired', [
      { ...returnedPending, query_count: 2 },
      returnedPending,
    ])).toBe(true)
  })

  it('原始預約狀態還是待付款時，即使付款符合條件也不算', () => {
    expect(hasLateReturnChecking('pending', [returnedPending])).toBe(false)
  })

  it('沒有任何付款時不算', () => {
    expect(hasLateReturnChecking('expired', [])).toBe(false)
  })
})

describe('lateReturnAdminStatus：後台付款記錄依查詢次數顯示狀態', () => {
  it.each([
    { queryCount: 0, status: 'late_checking' },
    { queryCount: 1, status: 'late_checking' },
    { queryCount: 2, status: 'late_unconfirmed' },
    { queryCount: 3, status: 'confirm_timeout' },
    { queryCount: 4, status: 'confirm_timeout' },
  ])('已查 $queryCount 次 → $status', ({ queryCount, status }) => {
    expect(lateReturnAdminStatus('expired', { ...returnedPending, query_count: queryCount })).toBe(status)
  })

  it.each(excluded)('$reason，照原本的付款狀態顯示', ({ bookingStatus, payment }) => {
    expect(lateReturnAdminStatus(bookingStatus, payment)).toBeNull()
  })
})
