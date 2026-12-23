import { describe, expect, it } from 'vitest'
import { adminPaymentStatus, type AdminPaymentFields } from '#shared/utils/adminPayment'

// 付款在後台顯示的狀態（shared/utils/adminPayment.ts）：付款記錄和會員資料的付款明細共用。
// 有被導回後的三種狀態、放棄付款的細節在 latePayment.test.ts。

const pay = (o: Partial<AdminPaymentFields> = {}): AdminPaymentFields =>
  ({ status: 'pending', returned_at: null, query_count: 0, reconcile_count: 0, anomaly: null, extra_reason: null, ...o })
const RETURNED = '2026-11-10T02:16:00Z'

describe('adminPaymentStatus', () => {
  it.each([
    ['還沒付款', pay(), 'pending', 'pending'],
    ['已付款', pay({ status: 'paid' }), 'paid', 'paid'],
    ['已全額退款', pay({ status: 'refunded' }), 'cancelled', 'refunded'],
    ['付款失敗', pay({ status: 'failed' }), 'pending', 'failed'],
    ['金額不符', pay({ anomaly: 'amount_mismatch' }), 'expired', 'anomaly'],
    ['先標失敗、補查才發現金額不符', pay({ status: 'failed', anomaly: 'amount_mismatch' }), 'expired', 'anomaly'],
    ['對帳查不出結果', pay({ anomaly: 'unresolved', reconcile_count: 2 }), 'expired', 'unresolved'],
    ['重複付款', pay({ status: 'paid', extra_reason: 'duplicate' }), 'paid', 'duplicate'],
    ['金額不符、核實後等退款', pay({ status: 'paid', extra_reason: 'amount_mismatch' }), 'expired', 'mismatch_refund'],
    ['預約失效後才被導回，還在確認', pay({ returned_at: RETURNED }), 'expired', 'late_checking'],
    ['查了 3 次都沒付', pay({ returned_at: RETURNED, query_count: 3 }), 'expired', 'confirm_timeout'],
    ['開了付款頁沒付，對帳查完了', pay({ reconcile_count: 2 }), 'expired', 'abandoned'],
  ] as const)('%s', (_, payment, booking, expected) => {
    expect(adminPaymentStatus(payment, booking)).toBe(expected)
  })

  it('異常的標記留著、但後來已經入帳：照入帳後的狀態，不再標異常', () => {
    expect(adminPaymentStatus(pay({ status: 'paid', anomaly: 'unresolved' }), 'paid')).toBe('paid')
  })
})
