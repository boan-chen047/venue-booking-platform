// 顧客自己的預約列表：讀出這位顧客的全部預約，算成列表上一筆的樣子（BookingListItem）。
// 「我的預約」（GET /api/bookings）和「付／退款」（GET /api/bookings/billing）共用，
// 兩頁同一筆預約的狀態、能不能付款、退款失敗原因才會一樣。
//
// 不用 SQL 篩選：「已失效」要看付款期限過了沒、「已完成」要看場次結束沒，這些不是資料庫欄位，
// 規則寫在前後端共用的 shared/utils/bookingSection.ts；一位顧客的預約只有幾百筆，全部讀出來不會慢。
import type { BookingListItem } from '#shared/types/booking'
import { displayStatus } from '#shared/utils/bookingSection'
import { hasLateReturnChecking } from '#shared/utils/latePayment'

const PAY_WINDOW_MS = 13 * 60e3 // 送出後 13 分鐘內才能進綠界（跟預約明細、資料庫函式 start_payment 同一個數字）
const MAX_ROWS = 1000 // Supabase 一次查詢最多回 1000 筆；超過要改成分批讀

/** 這位顧客的預約（最多最近建立的 1000 筆，見下面查詢的說明）。放哪一頁、哪一區由呼叫的人決定（sectionOf、billingGroupOf）。帶不出場地的不列 */
export async function listMyBookings(userId: number, now: Date = new Date()): Promise<BookingListItem[]> {
  // venue:venues(...) 順著外鍵把場地一起帶回來（停用的場地也要，以前的預約還是要看得到）
  const { data, error } = await useDb().from('bookings')
    .select('id, date, start_hour, hours, amount, status, created_at, expires_at, venue:venues(id, name, type), refunds(id, status, failure_reason, amount, succeeded_at), payments(status, returned_at, query_count)')
    .eq('user_id', userId)
    // 最多回傳最近建立的 1000 筆（新的在前）。超過時截掉的是最早建立的，很早以前的待退款、退款失敗也可能被截掉；
    // 作品集一位顧客不會到這個量，先不分批讀（12/07 審查，兩位都同意）
    .order('id', { ascending: false })
    .limit(MAX_ROWS)
  if (error) dbError('booking.list', error)

  return (data ?? []).filter(b => b.venue).map((b): BookingListItem => {
    const shown = displayStatus(b, now)
    // 最新的一筆退款（編號最大的）；取消中而且它失敗了，列表上要提醒顧客修改帳戶
    const latest = b.refunds.reduce<(typeof b.refunds)[number] | null>((x, y) => (!x || y.id > x.id ? y : x), null)
    return {
      id: b.id,
      venue: b.venue!,
      date: b.date,
      start_hour: b.start_hour,
      hours: b.hours,
      amount: b.amount,
      status: shown,
      expires_at: new Date(b.expires_at).toISOString(),
      can_pay: shown === 'pending' && now.getTime() < Date.parse(b.created_at) + PAY_WINDOW_MS,
      pay_before: new Date(Date.parse(b.created_at) + PAY_WINDOW_MS).toISOString(),
      refund_failure: shown === 'cancelling' && latest?.status === 'failed' ? latest.failure_reason : null,
      // 已失效、付款結果還在向綠界確認（看資料庫的原始狀態，規則在 shared/utils/latePayment.ts）
      late_payment_checking: hasLateReturnChecking(b.status, b.payments),
      // 待退款還沒有退款記錄（要等顧客填帳戶），會全額退，先用預約金額
      refund_amount: latest ? latest.amount : shown === 'refund_pending' ? b.amount : null,
      refund_done: latest?.status === 'succeeded',
      refunded_at: latest?.succeeded_at ? new Date(latest.succeeded_at).toISOString() : null,
    }
  })
}
