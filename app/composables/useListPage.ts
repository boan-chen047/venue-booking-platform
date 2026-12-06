// 預約明細、取消頁、收據的麵包屑與「回上一頁」：這筆預約列在哪個列表、哪一區（12/07 審查）。
// 規則跟列表同一份（shared/utils/billing.ts 的 listPageOf）：已付款在我的預約、打完的在我的預約的已完成，
// 付款區、退款區在付／退款；沒付款就結束的兩邊都不列，回 null。
// 已付款的場次打完要變「已完成」，所以跟著畫面的時鐘（useClock）算。
import type { BookingDetail } from '#shared/types/booking'
import { listPageOf } from '#shared/utils/billing'
import { sessionEnd } from '#shared/utils/bookingSection'

export function useListPage(booking: Ref<BookingDetail | null | undefined>) {
  const now = useClock()
  return computed(() => {
    const b = booking.value
    if (!b) return null
    const status = b.status === 'paid' && sessionEnd(b).getTime() <= now.value.getTime() ? 'done' : b.status
    return listPageOf({ status, late_payment_checking: b.late_payment_checking, refund_done: b.refund?.status === 'succeeded' })
  })
}

/** 麵包屑：（所在列表）＋其他層。兩邊都不列的預約省略列表那一層 */
export function crumbsWith(listPage: { label: string, to: string } | null, ...rest: { label: string, to?: string }[]) {
  return [...(listPage ? [listPage] : []), ...rest]
}
