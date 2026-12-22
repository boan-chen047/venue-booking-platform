// 營收與使用率報表的算法（04 API 表 D2）。後台「報表」（GET /api/admin/reports）和每月 1 日存到 Google Drive 的
// 月報表（E4，server/utils/backup.ts）共用，數字才會一樣（E4 情境：月報表跟後台報表選上個月時一樣）。
//   已收款    這段期間付款成功的金額（之後有沒有退款都算，退款另外列；重複付款、金額不符的也是收到的錢，一起算）
//   已退款    這段期間轉帳成功的退款
//   退款處理中 這段期間申請、還沒有結果的退款（處理中、確認中）
//   實收淨額  已收款 − 已退款
//   使用率    已付款時數 ÷（開放時數 − 暫停開放時數），只算啟用中的場地
// 12/22 加圖表（使用者要求「老闆想看的圖表」）：
//   上一期   前一天、上個月、去年的收款、退款、淨收入，算漲跌用
//   趨勢     選一年看每月、選一個月看每天、選一天看每小時的收款和退款（照入帳、轉帳成功的時間）
//   熱門時段 星期一到日 × 每個小時，已付款場次佔了幾小時（照場次的日期和時段）
//   各場地   收款（照入帳時間，付款屬於哪個場地看它的預約）和使用率
//   成交與流失 這段期間送出的預約，後來付款成功、取消退款、沒付款、還在等付款的各幾筆
//   顧客     這段期間新加入的會員；有付款的顧客幾位，其中幾位以前就付過款（回頭客）
// 測試帳號不算（12/23 使用者決定）：正式環境只算真的會員，開發模式（本機、BDD）只算測試帳號，跟備份、LINE 提醒同一個做法。
import type { AdminReport, ReportPeriodKind } from '#shared/types/admin'
import { overlapHours } from '#shared/utils/slot'

const DAY_MS = 24 * 3600e3
const IS_TEST = Boolean(import.meta.dev)
const pad = (n: number) => String(n).padStart(2, '0')

/** 期間的時間範圍 [from, to) 給付款、退款時間用；日期範圍 [firstDate, endDate) 給場次日期用 */
function rangeOf(period: ReportPeriodKind, value: string) {
  if (period === 'day') return { ...dayRange(value), firstDate: value, endDate: nextDate(value) }
  if (period === 'month') return monthRange(value)
  const firstDate = `${value}-01-01`
  const endDate = `${Number(value) + 1}-01-01`
  return { from: taipeiStart(firstDate), to: taipeiStart(endDate), firstDate, endDate }
}

/** 前一天、上個月、去年 */
export function previousValue(period: ReportPeriodKind, value: string): string {
  if (period === 'day') return new Date(Date.parse(`${value}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10)
  if (period === 'month') {
    const [y, m] = value.split('-').map(Number) as [number, number]
    return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`
  }
  return String(Number(value) - 1)
}

/** 某一刻在台北是哪一天、幾點 */
function taipeiParts(iso: string): { date: string, hour: number } {
  const t = new Date(Date.parse(iso) + 8 * 3600e3).toISOString()
  return { date: t.slice(0, 10), hour: Number(t.slice(11, 13)) }
}

/** 趨勢的格子：一年 12 個月、一個月每天、一天 24 小時；回傳格子和「這一刻落在哪一格」 */
export function reportBuckets(period: ReportPeriodKind, value: string) {
  if (period === 'year') {
    const keys = Array.from({ length: 12 }, (_, i) => `${value}-${pad(i + 1)}`)
    return { buckets: keys.map((key, i) => ({ key, label: `${i + 1} 月` })), keyOf: (iso: string) => taipeiParts(iso).date.slice(0, 7) }
  }
  if (period === 'month') {
    const { firstDate, endDate } = rangeOf(period, value)
    const days = Math.round((Date.parse(endDate) - Date.parse(firstDate)) / DAY_MS)
    const keys = Array.from({ length: days }, (_, i) => new Date(Date.parse(`${firstDate}T00:00:00Z`) + i * DAY_MS).toISOString().slice(0, 10))
    return { buckets: keys.map(key => ({ key, label: `${Number(key.slice(8))} 日` })), keyOf: (iso: string) => taipeiParts(iso).date }
  }
  return {
    buckets: Array.from({ length: 24 }, (_, h) => ({ key: pad(h), label: `${h} 點` })),
    keyOf: (iso: string) => pad(taipeiParts(iso).hour),
  }
}

/** 星期一是 0、星期日是 6 */
export const weekdayOf = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7

const amountOf = (p: { amount: number, received_amount: number | null }) => p.received_amount ?? p.amount

/** 一段時間收到、退出去的錢（上一期比較用；算法跟本期一樣） */
async function totalsBetween(from: string, to: string): Promise<{ received: number, refunded: number }> {
  const db = useDb()
  const [paid, refunded] = await Promise.all([
    fetchAll('admin.reports.prev_paid', (a, b) => db.from('payments').select('amount, received_amount, booking:bookings!inner(user:users!inner(is_test))').eq('booking.user.is_test', IS_TEST).in('status', ['paid', 'refunded']).gte('paid_at', from).lt('paid_at', to).order('id').range(a, b)),
    fetchAll('admin.reports.prev_refunded', (a, b) => db.from('refunds').select('amount, booking:bookings!inner(user:users!inner(is_test))').eq('booking.user.is_test', IS_TEST).eq('status', 'succeeded').gte('succeeded_at', from).lt('succeeded_at', to).order('id').range(a, b)),
  ])
  return { received: paid.reduce((s, p) => s + amountOf(p), 0), refunded: refunded.reduce((s, r) => s + r.amount, 0) }
}

/** period 是 day（value＝YYYY-MM-DD）、month（YYYY-MM）或 year（YYYY） */
export async function buildReport(period: ReportPeriodKind, value: string): Promise<AdminReport> {
  const range = rangeOf(period, value)
  const days = Math.round((Date.parse(range.endDate) - Date.parse(range.firstDate)) / DAY_MS)
  const prevValue = previousValue(period, value)
  const prevRange = rangeOf(period, prevValue)
  const db = useDb()

  // 加總用的表都要讀完：一次最多回 1000 筆（fetchAll）
  const [paid, refunded, refunding, venues, bookings, closures, created, newMembers, prev] = await Promise.all([
    // 金額不符經核實的，收到的是 received_amount（12/07 ACID 檢查 F1；12/08 起後台不做核實，暫時不會出現）
    fetchAll('admin.reports.paid', (a, b) => db.from('payments').select('amount, received_amount, paid_at, booking:bookings!inner(venue_id, user_id, user:users!inner(is_test))').eq('booking.user.is_test', IS_TEST).in('status', ['paid', 'refunded']).gte('paid_at', range.from).lt('paid_at', range.to).order('id').range(a, b)),
    fetchAll('admin.reports.refunded', (a, b) => db.from('refunds').select('amount, succeeded_at, booking:bookings!inner(user:users!inner(is_test))').eq('booking.user.is_test', IS_TEST).eq('status', 'succeeded').gte('succeeded_at', range.from).lt('succeeded_at', range.to).order('id').range(a, b)),
    fetchAll('admin.reports.refunding', (a, b) => db.from('refunds').select('amount, booking:bookings!inner(user:users!inner(is_test))').eq('booking.user.is_test', IS_TEST).in('status', ['processing', 'confirming']).gte('created_at', range.from).lt('created_at', range.to).order('id').range(a, b)),
    db.from('venues').select('id, name, open_hour, close_hour').eq('is_active', true).order('sort_order').order('id'),
    fetchAll('admin.reports.bookings', (a, b) => db.from('bookings').select('venue_id, date, start_hour, hours, user:users!inner(is_test)').eq('user.is_test', IS_TEST).eq('status', 'paid').gte('date', range.firstDate).lt('date', range.endDate).order('id').range(a, b)),
    fetchAll('admin.reports.closures', (a, b) => db.from('venue_closures').select('venue_id, start_hour, end_hour').gte('date', range.firstDate).lt('date', range.endDate).order('id').range(a, b)),
    fetchAll('admin.reports.created', (a, b) => db.from('bookings').select('status, paid_at, user:users!inner(is_test)').eq('user.is_test', IS_TEST).gte('created_at', range.from).lt('created_at', range.to).order('id').range(a, b)),
    db.from('users').select('id', { count: 'exact', head: true }).eq('is_test', IS_TEST).gte('created_at', range.from).lt('created_at', range.to),
    totalsBetween(prevRange.from, prevRange.to),
  ])
  if (venues.error) dbError('admin.reports.venues', venues.error)
  if (newMembers.error) dbError('admin.reports.members', newMembers.error)
  const venueRows = venues.data ?? []

  const sum = (rows: { amount: number }[] | null) => (rows ?? []).reduce((total, r) => total + r.amount, 0)
  const hoursBy = <T extends { venue_id: number }>(rows: T[] | null, hours: (row: T) => number) => {
    const map = new Map<number, number>()
    for (const r of rows ?? []) map.set(r.venue_id, (map.get(r.venue_id) ?? 0) + hours(r))
    return map
  }
  const paidHours = hoursBy(bookings, b => b.hours)
  // 暫停開放只扣跟場地目前開放時間重疊的部分（11/30：開放時間可以改了，以前設的暫停可能有一段已經不在開放時間內）
  const hoursOf = new Map(venueRows.map(v => [v.id, v]))
  const closedHours = hoursBy(closures, (c) => {
    const v = hoursOf.get(c.venue_id)
    return v ? overlapHours(c.start_hour, c.end_hour, v.open_hour, v.close_hour) : 0
  })

  // 收款：總數、各場地、各時段
  const received = paid.reduce((s, p) => s + amountOf(p), 0)
  const refundedTotal = sum(refunded)
  const revenueByVenue = new Map<number, number>()
  const { buckets, keyOf } = reportBuckets(period, value)
  const trend = new Map(buckets.map(b => [b.key, { ...b, received: 0, refunded: 0 }]))
  for (const p of paid) {
    const venueId = p.booking?.venue_id
    if (venueId) revenueByVenue.set(venueId, (revenueByVenue.get(venueId) ?? 0) + amountOf(p))
    const t = p.paid_at ? trend.get(keyOf(p.paid_at)) : undefined
    if (t) t.received += amountOf(p)
  }
  for (const r of refunded) {
    const t = r.succeeded_at ? trend.get(keyOf(r.succeeded_at)) : undefined
    if (t) t.refunded += r.amount
  }

  // 熱門時段：只畫場地開放的那幾個小時（所有啟用場地最早開門到最晚關門）
  const openFrom = venueRows.length ? Math.min(...venueRows.map(v => v.open_hour)) : 0
  const openTo = venueRows.length ? Math.max(...venueRows.map(v => v.close_hour)) : 24
  const hours = Array.from({ length: Math.max(openTo - openFrom, 0) }, (_, i) => openFrom + i)
  const cells = Array.from({ length: 7 }, () => hours.map(() => 0))
  for (const b of bookings) {
    const row = cells[weekdayOf(b.date)]!
    for (let h = b.start_hour; h < b.start_hour + b.hours; h++) {
      const i = h - openFrom
      if (i >= 0 && i < hours.length) row[i] = row[i]! + 1
    }
  }

  // 成交與流失：這段期間送出的預約後來怎麼了
  const CANCELLED = new Set(['cancelling', 'refund_pending', 'cancelled'])
  const funnel = { submitted: created.length, paid: 0, cancelled_after_paid: 0, unpaid: 0, waiting: 0 }
  for (const b of created) {
    if (b.status === 'pending' || b.status === 'payment_confirming') funnel.waiting++
    else if (b.paid_at) {
      funnel.paid++
      if (CANCELLED.has(b.status)) funnel.cancelled_after_paid++
    }
    else funnel.unpaid++
  }

  // 顧客：有付款的幾位，其中幾位在這段期間以前就付過款
  const payers = [...new Set(paid.map(p => p.booking?.user_id).filter((id): id is number => typeof id === 'number'))]
  let returning = 0
  // 一次查 200 位：編號是放在網址上送的，看整年、顧客很多時會太長
  for (let i = 0; i < payers.length; i += 200) {
    const ids = payers.slice(i, i + 200)
    const before = await fetchAll('admin.reports.returning', (a, b) => db.from('bookings').select('user_id').in('user_id', ids).not('paid_at', 'is', null).lt('paid_at', range.from).order('id').range(a, b))
    returning += new Set(before.map(r => r.user_id)).size
  }

  return {
    period,
    value,
    received,
    refunded: refundedTotal,
    refunding: sum(refunding),
    net: received - refundedTotal,
    previous: { value: prevValue, received: prev.received, refunded: prev.refunded, net: prev.received - prev.refunded },
    trend: [...trend.values()],
    heatmap: { hours, cells },
    venues: venueRows.map((v) => {
      const open = (v.close_hour - v.open_hour) * days - (closedHours.get(v.id) ?? 0)
      const used = paidHours.get(v.id) ?? 0
      return {
        id: v.id, name: v.name, paid_hours: used, open_hours: Math.max(open, 0),
        usage_pct: open > 0 ? Math.round((used / open) * 100) : 0, revenue: revenueByVenue.get(v.id) ?? 0,
      }
    }),
    funnel,
    customers: { new_members: newMembers.count ?? 0, paying: payers.length, returning },
    updated_at: new Date().toISOString(),
  }
}

/** 一段時間裡收到的錢和筆數（照入帳時間）。付款記錄的「已收款」用這個，跟報表的「收款」同一套算法，數字才會一樣（決策紀錄 12/10） */
export async function receivedBetween(from: string, to: string): Promise<{ received: number, count: number }> {
  const db = useDb()
  const rows = await fetchAll('admin.payments.received', (a, b) => db.from('payments').select('amount, received_amount, booking:bookings!inner(user:users!inner(is_test))')
    .eq('booking.user.is_test', IS_TEST).in('status', ['paid', 'refunded']).gte('paid_at', from).lt('paid_at', to).order('id').range(a, b))
  return { received: rows.reduce((sum, p) => sum + amountOf(p), 0), count: rows.length }
}
