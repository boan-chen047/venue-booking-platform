import { describe, expect, it } from 'vitest'
import {
  bookingKey,
  bookingSlotText,
  cancellingText,
  dateTimeText,
  lateReasonText,
  paymentTypeText,
  refundFailureNext,
  refundFailureText,
} from '../../../../app/composables/useBooking'

// 預約明細的文字（app/composables/useBooking.ts）。時間一律照台北顯示。讀資料的 useBooking 本身由 BDD 檢查。

describe('預約明細的文字', () => {
  it('bookingKey：明細、取消、退款結果、收據、付款結果共用同一個快取名稱', () => {
    expect(bookingKey(12)).toBe('booking-12')
  })

  it('bookingSlotText：「12/21（一） 18:00–20:00（2 小時）」', () => {
    expect(bookingSlotText({ date: '2026-12-21', start_hour: 18, hours: 2 })).toBe('12/21（一） 18:00–20:00（2 小時）')
  })

  it('bookingSlotText：早上的場次補零、到 21:00', () => {
    expect(bookingSlotText({ date: '2026-12-27', start_hour: 9, hours: 1 })).toBe('12/27（日） 09:00–10:00（1 小時）')
    expect(bookingSlotText({ date: '2026-12-21', start_hour: 18, hours: 3 })).toBe('12/21（一） 18:00–21:00（3 小時）')
  })

  it.each([
    ['Credit_CreditCard', '信用卡'],
    ['WebATM_TAISHIN', '網路 ATM'],
    ['ATM_TAISHIN', 'ATM 轉帳'],
    ['CVS_CVS', 'CVS_CVS'],
    [null, '—'],
    ['', '—'],
  ])('paymentTypeText %s → %s', (type, expected) => {
    expect(paymentTypeText(type)).toBe(expected)
  })

  it.each([
    ['invalid_account', '銀行回覆帳號有誤'],
    ['retry_limit', '重新轉帳 3 次都沒有成功'],
    [null, '轉帳沒有成功'],
    ['something_else', '轉帳沒有成功'],
  ])('refundFailureText %s', (reason, expected) => {
    expect(refundFailureText(reason)).toBe(expected)
  })

  it('lateReasonText：三種待退款原因各有說明，沒有原因的用「過了期限」那句', () => {
    expect(lateReasonText('cancelled')).toContain('你取消這筆預約之後')
    expect(lateReasonText('started')).toBe('收到付款時，這個場次已經開始了')
    expect(lateReasonText('taken')).toContain('已經過了期限')
    expect(lateReasonText(null)).toBe(lateReasonText('taken'))
  })

  it('refundFailureNext：顧客取消的才提「時段還保留著」', () => {
    expect(refundFailureNext('customer_cancel')).toBe('錢還在場館，時段也還保留著，修改帳戶後會重新退款。')
    expect(refundFailureNext('late_payment' as never)).toBe('錢還在場館，修改帳戶後會重新退款。')
    expect(refundFailureNext(undefined)).toBe('錢還在場館，修改帳戶後會重新退款。')
  })

  it('cancellingText：顧客取消的（或不知道原因）說時段才會釋放；晚到付款的只說退款處理中', () => {
    expect(cancellingText('customer_cancel')).toBe('取消處理中，退款成功後時段才會釋放。')
    expect(cancellingText(undefined)).toBe('取消處理中，退款成功後時段才會釋放。')
    expect(cancellingText('late_payment' as never)).toBe('退款處理中，退款成功後會產生退款收據。')
  })

  it('dateTimeText：台北時間「2026/12/21 08:05」，UTC 晚上已經是台北的隔天', () => {
    expect(dateTimeText('2026-12-21T00:05:00Z')).toBe('2026/12/21 08:05')
    expect(dateTimeText('2026-12-31T16:30:00Z')).toBe('2027/01/01 00:30')
  })
})
