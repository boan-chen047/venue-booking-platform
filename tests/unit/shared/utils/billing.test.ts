// 付／退款頁（B4）：哪些預約要列、放哪一區、按鈕是什麼、怎麼排（shared/utils/billing.ts）
import { describe, expect, it } from 'vitest'
import type { BookingListItem } from '#shared/types/booking'
import type { BookingStatus } from '#shared/types/status'
import { billingAction, billingChip, billingGroupOf, listPageOf, receiptBackTo, sortBilling } from '#shared/utils/billing'

function item(id: number, status: BookingStatus, extra: Partial<BookingListItem> = {}): BookingListItem {
  return {
    id, venue: { id: 1, name: 'A 羽球場', type: '羽球場' }, date: '2026-12-10', start_hour: 18, hours: 1, amount: 300,
    status, expires_at: '2026-12-06T10:15:00.000Z', can_pay: false, can_cancel: false, refund_failure: null, late_payment_checking: false, refund_amount: null, refund_done: false, refunded_at: null, pay_before: '2026-12-06T10:13:00.000Z', ...extra,
  }
}

describe('billingGroupOf：放哪一區', () => {
  it('待付款、付款確認中放付款區', () => {
    expect(billingGroupOf(item(1, 'pending'))).toBe('pay')
    expect(billingGroupOf(item(1, 'payment_confirming'))).toBe('pay')
  })
  it('已失效但付款結果還在向綠界確認的，也放付款區；一般的已失效不列', () => {
    expect(billingGroupOf(item(1, 'expired', { late_payment_checking: true }))).toBe('pay')
    expect(billingGroupOf(item(1, 'expired'))).toBeNull()
  })
  it('待退款、取消中放退款區', () => {
    expect(billingGroupOf(item(1, 'refund_pending'))).toBe('refund')
    expect(billingGroupOf(item(1, 'cancelling'))).toBe('refund')
  })
  it('已取消而且退款成功的，留在退款區當紀錄（12/07）', () => {
    expect(billingGroupOf(item(1, 'cancelled', { refund_done: true, refund_amount: 300 }))).toBe('refund')
  })
  it('沒付款就取消的、已付款、已完成不列（12/07 使用者決定沒付款的哪裡都不列）', () => {
    for (const s of ['paid', 'done', 'cancelled'] as const) expect(billingGroupOf(item(1, s))).toBeNull()
  })
})

describe('billingAction：每筆的按鈕', () => {
  it('還能進綠界的待付款：前往付款', () => {
    expect(billingAction(item(7, 'pending', { can_pay: true }))).toEqual({ label: '前往付款', pay: true, urgent: true })
  })
  it('送出滿 13 分鐘的待付款：取消並重新預約', () => {
    expect(billingAction(item(7, 'pending'))).toEqual({ label: '取消並重新預約', to: '/my/bookings/7/cancel?rebook=1', urgent: true })
  })
  it('待退款：填寫退款帳戶', () => {
    expect(billingAction(item(7, 'refund_pending'))).toEqual({ label: '填寫退款帳戶', to: '/my/bookings/7/cancel', urgent: true })
  })
  it('取消中、退款失敗：修改退款帳戶；還在處理：查看退款進度', () => {
    expect(billingAction(item(7, 'cancelling', { refund_failure: 'invalid_account' }))).toEqual({ label: '修改退款帳戶', to: '/my/bookings/7/cancel', urgent: true })
    expect(billingAction(item(7, 'cancelling'))).toEqual({ label: '查看退款進度', to: '/my/bookings/7/refund', urgent: false })
  })
  it('退完的：退款收據，標籤顯示退款成功', () => {
    const b = item(7, 'cancelled', { refund_done: true, refund_amount: 300 })
    expect(billingAction(b)).toEqual({ label: '退款收據', to: '/my/bookings/7/refund-receipt', urgent: false })
    expect(billingChip(b)).toBe('succeeded')
    expect(billingChip(item(7, 'refund_pending'))).toBe('refund_pending')
  })
  it('付款確認中：查看明細', () => {
    expect(billingAction(item(7, 'payment_confirming'))).toEqual({ label: '查看明細', to: '/my/bookings/7', urgent: false })
  })
})

describe('sortBilling：要動手的排前面', () => {
  it('待付款依付款期限，再來付款確認中', () => {
    const list = sortBilling([
      item(1, 'payment_confirming', { date: '2026-12-07' }),
      item(2, 'pending', { can_pay: true, expires_at: '2026-12-06T10:20:00.000Z' }),
      item(3, 'pending', { can_pay: true, expires_at: '2026-12-06T10:10:00.000Z' }),
    ])
    expect(list.map(b => b.id)).toEqual([3, 2, 1])
  })
  it('退完的紀錄排最後，依退款成功時間由新到舊（不是場次時間）', () => {
    const list = sortBilling([
      // 場次比較晚、但比較早退完
      item(1, 'cancelled', { date: '2026-12-20', refund_done: true, refunded_at: '2026-12-02T03:00:00.000Z' }),
      item(2, 'cancelling', { date: '2026-12-20' }),
      // 場次比較早、但最近才退完
      item(3, 'cancelled', { date: '2026-12-05', refund_done: true, refunded_at: '2026-12-06T03:00:00.000Z' }),
      item(4, 'refund_pending', { date: '2026-12-25' }),
    ])
    expect(list.map(b => b.id)).toEqual([4, 2, 3, 1])
  })
  it('退款失敗、待退款在處理中的前面，同一類依場次時間由近到遠', () => {
    const list = sortBilling([
      item(1, 'cancelling', { date: '2026-12-08' }),
      item(2, 'refund_pending', { date: '2026-12-12' }),
      item(3, 'cancelling', { date: '2026-12-09', refund_failure: 'retry_limit' }),
    ])
    expect(list.map(b => b.id)).toEqual([3, 2, 1])
  })
})

describe('listPageOf：麵包屑和回上一頁要回哪個列表', () => {
  const g = (status: BookingStatus, extra: { late_payment_checking?: boolean, refund_done?: boolean } = {}) =>
    listPageOf({ status, late_payment_checking: false, refund_done: false, ...extra })
  it('已付款 → 我的預約；已完成 → 我的預約的已完成', () => {
    expect(g('paid')).toEqual({ label: '我的預約', to: '/my/bookings' })
    expect(g('done')).toEqual({ label: '我的預約', to: '/my/bookings?section=done' })
  })
  it('付款區、退款區 → 付／退款的那一區', () => {
    expect(g('pending')).toEqual({ label: '付／退款', to: '/my/payments?tab=pay' })
    expect(g('expired', { late_payment_checking: true })).toEqual({ label: '付／退款', to: '/my/payments?tab=pay' })
    expect(g('refund_pending')).toEqual({ label: '付／退款', to: '/my/payments?tab=refund' })
    expect(g('cancelled', { refund_done: true })).toEqual({ label: '付／退款', to: '/my/payments?tab=refund' })
  })
  it('沒付款就結束的兩邊都不列 → null', () => {
    expect(g('expired')).toBeNull()
    expect(g('cancelled')).toBeNull()
  })
})

describe('receiptBackTo（收據頁的回上一頁）', () => {
  it('從這筆預約的明細、退款進度點進來 → 回原頁（網址的參數照留）', () => {
    expect(receiptBackTo('/my/bookings/12', 12)).toBe('/my/bookings/12')
    expect(receiptBackTo('/my/bookings/12/refund', 12)).toBe('/my/bookings/12/refund')
    expect(receiptBackTo('/my/bookings/12?from=pay', 12)).toBe('/my/bookings/12?from=pay')
  })

  it('沒有上一頁、別的預約、別的頁面、站外網址 → 回這筆預約的明細', () => {
    for (const back of [undefined, null, 123, '', '/my/bookings/120', '/my/bookings/1', '/my/bookings/12/cancel', '/my/payments?tab=refund', '/', 'https://evil.example/my/bookings/12', '//evil.example/my/bookings/12']) {
      expect(receiptBackTo(back, 12)).toBe('/my/bookings/12')
    }
  })
})
