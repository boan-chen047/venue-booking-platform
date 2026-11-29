// GET /api/bookings：我的預約列表（04 API 表 B3）。
// 參數：section（active 正在進行／done 已完成）、status、venue_id、month（YYYY-MM）、page（一頁 20 筆）。
//
// 分區、篩選、排序、分頁都在這裡用程式做，不是用 SQL：
// 「正在進行／已完成」要拿場次結束時間跟現在比，「已失效」要看付款期限過了沒，這些不是資料庫裡的欄位，
// 用 SQL 寫要把同一套判斷再寫一次；改成把這位顧客的預約全部讀出來，交給前後端共用的 shared/utils/bookingSection.ts。
// 一位顧客的預約很少（同時最多 2 筆待付款、一筆最多 3 小時），幾年下來也只有幾百筆，全部讀出來不會慢。
import type { BookingList, BookingListItem } from '#shared/types/booking'
import { SECTION_STATUSES, compareBookings, displayStatus, sectionOf, type BookingSection } from '#shared/utils/bookingSection'
import { hasLateReturnChecking } from '#shared/utils/latePayment'

const PAGE_SIZE = 20
const PAY_WINDOW_MS = 13 * 60e3 // 送出後 13 分鐘內才能進綠界（跟預約明細、資料庫函式 start_payment 同一個數字）
const MAX_ROWS = 1000 // Supabase 一次查詢最多回 1000 筆；超過要改成分批讀

export default defineEventHandler(async (event): Promise<BookingList> => {
  const user = await requireMember(event)
  const q = getQuery(event)

  // 參數不合規定就當成沒帶，不回錯誤：網址是顧客看得到、改得到的，亂改不該看到錯誤頁
  const section: BookingSection = q.section === 'done' ? 'done' : 'active'
  const status = SECTION_STATUSES[section].find(s => s === q.status)
  const venueId = Number(q.venue_id)
  const month = typeof q.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(q.month) ? q.month : null
  const page = Math.max(1, Math.floor(Number(q.page)) || 1)

  // 只查自己的；venue:venues(...) 順著外鍵把場地一起帶回來（停用的場地也要，以前的預約還是要看得到）
  const { data, error } = await useDb().from('bookings')
    .select('id, date, start_hour, hours, amount, status, created_at, expires_at, venue:venues(id, name, type), refunds(id, status, failure_reason), payments(status, returned_at, query_count)')
    .eq('user_id', user.id)
    .limit(MAX_ROWS)
  if (error) dbError('booking.list', error)

  const now = new Date()
  const all = (data ?? []).filter(b => b.venue).map((b) => {
    const shown = displayStatus(b, now)
    // 最新的一筆退款（編號最大的）；取消中而且它失敗了，列表上要提醒顧客修改帳戶
    const latest = b.refunds.reduce<(typeof b.refunds)[number] | null>((x, y) => (!x || y.id > x.id ? y : x), null)
    const item: BookingListItem = {
      id: b.id,
      venue: b.venue!,
      date: b.date,
      start_hour: b.start_hour,
      hours: b.hours,
      amount: b.amount,
      status: shown,
      expires_at: new Date(b.expires_at).toISOString(),
      can_pay: shown === 'pending' && now.getTime() < Date.parse(b.created_at) + PAY_WINDOW_MS,
      refund_failure: shown === 'cancelling' && latest?.status === 'failed' ? latest.failure_reason : null,
      // 已失效、付款結果還在向綠界確認（看資料庫的原始狀態，規則在 shared/utils/latePayment.ts）
      late_payment_checking: hasLateReturnChecking(b.status, b.payments),
    }
    return { item, section: sectionOf(shown) }
  })

  const inSection = all.filter(r => r.section === section).map(r => r.item)
  const filtered = inSection
    .filter(b => !status || b.status === status)
    .filter(b => !(Number.isInteger(venueId) && venueId > 0) || b.venue.id === venueId)
    .filter(b => !month || b.date.startsWith(month))
    .sort(compareBookings(section))

  // 篩選的選項只列這一區真的有的場地和月份（不看其他篩選條件），選了不會一筆都沒有
  const venues = new Map<number, string>()
  for (const b of inSection) venues.set(b.venue.id, b.venue.name)
  const months = [...new Set(inSection.map(b => b.date.slice(0, 7)))].sort().reverse()

  return {
    section,
    items: filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    total: filtered.length,
    page,
    page_size: PAGE_SIZE,
    counts: {
      active: all.filter(r => r.section === 'active').length,
      done: all.filter(r => r.section === 'done').length,
    },
    venues: [...venues].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant')),
    months,
  }
})
