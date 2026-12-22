// 付／退款頁（功能清單 B4）：哪些預約要列出來、放在哪一區、每筆的按鈕是什麼。
// 12/06 使用者提出；12/07 改成「我的預約只放成立的預約」，錢的事都在這一頁：
//   付款區：待付款（從綠界直接離開的可以在這裡重新進去付款）、付款確認中、已失效但付款結果還在向綠界確認
//   退款區：待退款（要填退款帳戶）、取消中（退款失敗要修改帳戶；處理中的可以看進度）、
//           已取消而且退款成功的（退完的紀錄，可以看退款收據）。每筆都顯示退多少錢
//   沒付款就結束的（自己取消待付款、逾時失效）哪裡都不列（12/07 使用者決定）
// 按鈕連到的都是原本就有的頁面，這一頁不另外做付款或填帳戶的畫面，規則才不會分兩份。
import type { BookingListItem } from '../types/booking'
import type { StatusCode } from '../types/status'
import { compareBookings, sectionOf } from './bookingSection'

export type BillingGroup = 'pay' | 'refund'

type GroupInput = Pick<BookingListItem, 'status' | 'late_payment_checking' | 'refund_done'>

/** 放哪一區；null 是不列（已付款、已完成、沒付款就取消或失效的） */
export function billingGroupOf(b: GroupInput): BillingGroup | null {
  if (b.status === 'pending' || b.status === 'payment_confirming') return 'pay'
  // 已失效、或自己取消後才在綠界刷卡（12/07 ACID 檢查 F4），付款結果還在向綠界確認
  if ((b.status === 'expired' || b.status === 'cancelled') && b.late_payment_checking) return 'pay'
  if (b.status === 'refund_pending' || b.status === 'cancelling') return 'refund'
  if (b.status === 'cancelled' && b.refund_done) return 'refund'
  return null
}

/** 每筆的按鈕：pay 是直接前往綠界（頁面上打 POST /api/bookings/{id}/payments）；to 是連到原本的頁面 */
export type BillingAction =
  | { label: '前往付款', pay: true, urgent: true }
  | { label: string, to: string, urgent: boolean }

type ActionInput = Pick<BookingListItem, 'id' | 'status' | 'can_pay' | 'refund_failure' | 'late_payment_checking'>

export function billingAction(b: ActionInput): BillingAction {
  const base = `/my/bookings/${b.id}`
  switch (b.status) {
    case 'pending': return b.can_pay
      ? { label: '前往付款', pay: true, urgent: true }
      // 送出滿 13 分鐘不能再進綠界：跟預約明細一樣，改放「取消並重新預約」（不算未付款次數）
      : { label: '取消並重新預約', to: `${base}/cancel?rebook=1`, urgent: true }
    case 'refund_pending': return { label: '填寫退款帳戶', to: `${base}/cancel`, urgent: true }
    case 'cancelling': return b.refund_failure
      ? { label: '修改退款帳戶', to: `${base}/cancel`, urgent: true }
      : { label: '查看退款進度', to: `${base}/refund`, urgent: false }
    // 已取消：退款成功的看退款收據；取消後才刷卡、付款結果還在確認的（F4）看明細
    case 'cancelled': return b.late_payment_checking
      ? { label: '查看明細', to: base, urgent: false }
      : { label: '退款收據', to: `${base}/refund-receipt`, urgent: false }
    // 付款確認中、已失效但付款結果確認中：顧客沒有要做的事，看明細就好
    default: return { label: '查看明細', to: base, urgent: false }
  }
}

/** 狀態標籤：退完的顯示「退款成功」，比「已取消」清楚錢已經回來了 */
export function billingChip(b: Pick<BookingListItem, 'status' | 'late_payment_checking'>): StatusCode {
  return b.status === 'cancelled' && !b.late_payment_checking ? 'succeeded' : b.status
}

/** 排序的大類：0 要顧客動手、1 等系統處理、2 已經退完的紀錄 */
function rank(b: ActionInput): number {
  if (b.status === 'cancelled' && !b.late_payment_checking) return 2
  return billingAction(b).urgent ? 0 : 1
}

/**
 * 要動手的排最前面，再來是還在處理的，退完的紀錄放最後：
 * 待付款依付款期限；其他依場次時間由近到遠；退完的紀錄依退款成功時間由新到舊（最近退的在上面，12/07 審查）
 */
export function sortBilling(items: BookingListItem[]): BookingListItem[] {
  const upcoming = compareBookings<BookingListItem>('active')
  const refundedAt = (b: BookingListItem) => (b.refunded_at ? Date.parse(b.refunded_at) : 0)
  return [...items].sort((a, b) => {
    const ra = rank(a)
    const rb = rank(b)
    if (ra !== rb) return ra - rb
    if (a.status === 'pending' && b.status === 'pending') return Date.parse(a.expires_at) - Date.parse(b.expires_at) || a.id - b.id
    return ra === 2 ? refundedAt(b) - refundedAt(a) || b.id - a.id : upcoming(a, b)
  })
}

/**
 * 這筆預約列在哪個列表、哪一區（預約明細、取消頁、收據的麵包屑和「回上一頁」用，12/07 審查）：
 * 正在進行 → 我的預約；已完成 → 我的預約的已完成；付款區、退款區 → 付／退款的那一區；
 * 兩邊都不列的（沒付款就取消、逾時失效）回 null，麵包屑就不放列表那一層
 */
export function listPageOf(b: GroupInput): { label: string, to: string } | null {
  const section = sectionOf(b.status)
  if (section === 'active') return { label: '我的預約', to: '/my/bookings' }
  if (section === 'done') return { label: '我的預約', to: '/my/bookings?section=done' }
  const group = billingGroupOf(b)
  if (group) return { label: '付／退款', to: `/my/payments?tab=${group}` }
  return null
}

/**
 * 收據頁（付款收據、退款收據）的「回上一頁」要去哪（12/22 使用者要求）。
 * 收據是從預約明細或退款進度點進來的：上一頁是這筆預約的這兩頁就回那裡；
 * 從別的地方（重新整理、別的預約、站外、直接打網址）進來的，回這筆預約的明細。
 * back 是 vue-router 放在 history.state.back 的上一頁網址。
 */
export function receiptBackTo(back: unknown, bookingId: number): string {
  const detail = `/my/bookings/${bookingId}`
  if (typeof back !== 'string') return detail
  const path = back.split(/[?#]/)[0]
  return path === detail || path === `${detail}/refund` ? back : detail
}
