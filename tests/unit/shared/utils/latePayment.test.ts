import { describe, expect, it } from 'vitest'
import { RECONCILE_LIMIT, hasLateReturnChecking, isAbandonedPayment, isLateReturnChecking, lateReturnAdminStatus, type PaymentCheckFields } from '#shared/utils/latePayment'
import { RECONCILE_MINUTES } from '../../../../server/utils/scheduled'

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

describe('isAbandonedPayment：後台的「放棄付款」（12/22）', () => {
  // 12/07 的實際情況：同一筆預約先開一次付款頁沒付（這筆），又開一次刷卡成功，之後取消退款
  const abandoned = { status: 'pending', returned_at: null, query_count: 0, reconcile_count: 2 }

  it('對帳次數跟排程一樣是 2 次（第 2、24 小時）', () => {
    expect(RECONCILE_LIMIT).toBe(RECONCILE_MINUTES.length)
  })

  it('沒被導回、兩次對帳都查完、預約已經不等這筆付款 → 放棄付款', () => {
    for (const booking of ['expired', 'cancelled', 'paid', 'cancelling', 'refund_pending']) {
      expect(isAbandonedPayment(booking, abandoned)).toBe(true)
    }
  })

  it('預約還在等付款（待付款、付款確認中）→ 不是', () => {
    expect(isAbandonedPayment('pending', abandoned)).toBe(false)
    expect(isAbandonedPayment('payment_confirming', abandoned)).toBe(false)
  })

  it('對帳還沒查完（0、1 次、沒有紀錄）→ 不是：綠界的結果可能還在路上', () => {
    expect(isAbandonedPayment('cancelled', { ...abandoned, reconcile_count: 1 })).toBe(false)
    expect(isAbandonedPayment('cancelled', { ...abandoned, reconcile_count: 0 })).toBe(false)
    expect(isAbandonedPayment('cancelled', { ...abandoned, reconcile_count: null })).toBe(false)
  })

  it('有被導回（綠界說付款成功）→ 不是，照確認中／未查到付款顯示', () => {
    expect(isAbandonedPayment('cancelled', { ...abandoned, returned_at: '2026-12-07T00:19:00+08:00' })).toBe(false)
  })

  it('已付款、付款失敗、已退款 → 不是', () => {
    for (const status of ['paid', 'failed', 'refunded']) {
      expect(isAbandonedPayment('cancelled', { ...abandoned, status })).toBe(false)
    }
  })
})
