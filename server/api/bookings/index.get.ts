// GET /api/bookings：我的預約列表（04 API 表 B3）。
// 參數：section（active 正在進行／done 已完成）、venue_id、month（YYYY-MM）、page（一頁 20 筆）。
// 12/07 起只列成立的預約（已付款、已完成），兩區各只有一種狀態，所以拿掉狀態篩選；其他狀態在付／退款（billing.get.ts）。
//
// 分區、篩選、排序、分頁都在這裡用程式做，不是用 SQL：
// 「正在進行／已完成」要拿場次結束時間跟現在比，「已失效」要看付款期限過了沒，這些不是資料庫裡的欄位，
// 用 SQL 寫要把同一套判斷再寫一次；改成把這位顧客的預約全部讀出來（server/utils/bookingList.ts），交給前後端共用的 shared/utils/bookingSection.ts。
// 一位顧客的預約很少（同時最多 2 筆待付款、一筆最多 3 小時），幾年下來也只有幾百筆，全部讀出來不會慢。
import type { BookingList } from '#shared/types/booking'
import { compareBookings, sectionOf, type BookingSection } from '#shared/utils/bookingSection'

const PAGE_SIZE = 20

export default defineEventHandler(async (event): Promise<BookingList> => {
  const user = await requireMember(event)
  const q = getQuery(event)

  // 參數不合規定就當成沒帶，不回錯誤：網址是顧客看得到、改得到的，亂改不該看到錯誤頁
  const section: BookingSection = q.section === 'done' ? 'done' : 'active'
  const venueId = Number(q.venue_id)
  const month = typeof q.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(q.month) ? q.month : null
  const page = Math.max(1, Math.floor(Number(q.page)) || 1)

  // 只查自己的；讀資料、算狀態在 server/utils/bookingList.ts（付／退款頁也用同一份）
  const all = await listMyBookings(user.id)

  const inSection = all.filter(b => sectionOf(b.status) === section)
  const filtered = inSection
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
      active: all.filter(b => sectionOf(b.status) === 'active').length,
      done: all.filter(b => sectionOf(b.status) === 'done').length,
    },
    venues: [...venues].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant')),
    months,
  }
})
