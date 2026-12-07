// GET /api/bookings/billing：付／退款頁（功能清單 B4，12/06）。
// 分付款、退款兩區（退款區含已經退完的紀錄，12/07）；哪些要列、怎麼排在 shared/utils/billing.ts（有單元測試）。
// 讀資料、算狀態跟「我的預約」共用 server/utils/bookingList.ts，兩頁同一筆預約看到的狀態一樣。
// 網址是固定的 billing，會比 [id].get.ts 先比對到，不會被當成預約編號。
import type { BillingList } from '#shared/types/booking'
import { billingGroupOf, sortBilling } from '#shared/utils/billing'

export default defineEventHandler(async (event): Promise<BillingList> => {
  const user = await requireMember(event)
  const [items, extra] = await Promise.all([listMyBookings(user.id), listMyExtraPayments(user.id)])
  return {
    server_time: new Date().toISOString(),
    pay: sortBilling(items.filter(b => billingGroupOf(b) === 'pay')),
    refund: sortBilling(items.filter(b => billingGroupOf(b) === 'refund')),
    // 收了要退的款項：還沒退完的在前面
    extra: [...extra].sort((a, b) => Number(a.refund?.status === 'succeeded') - Number(b.refund?.status === 'succeeded') || b.payment_id - a.payment_id),
  }
})
