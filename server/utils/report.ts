// 營收與使用率報表的算法（04 API 表 D2）。後台「報表」（GET /api/admin/reports）和每月 1 日存到 Google Drive 的
// 月報表（E4，server/utils/backup.ts）共用，數字才會一樣（E4 情境：月報表跟後台報表選上個月時一樣）。
//   已收款    這段期間付款成功的金額（之後有沒有退款都算，退款另外列；重複付款、金額不符的也是收到的錢，一起算）
//   已退款    這段期間轉帳成功的退款
//   退款處理中 這段期間申請、還沒有結果的退款（處理中、確認中）
//   實收淨額  已收款 − 已退款
//   使用率    已付款時數 ÷（開放時數 − 暫停開放時數），只算啟用中的場地
import type { AdminReport } from '#shared/types/admin'
import { overlapHours } from '#shared/utils/slot'

const DAY_MS = 24 * 3600e3

/** period 是 day（value＝YYYY-MM-DD）或 month（value＝YYYY-MM） */
export async function buildReport(period: 'day' | 'month', value: string): Promise<AdminReport> {
  // 時間範圍 [from, to) 給付款、退款時間用；日期範圍 [firstDate, endDate) 給場次日期用
  const range = period === 'day'
    ? { ...dayRange(value), firstDate: value, endDate: nextDate(value) }
    : monthRange(value)
  const days = Math.round((Date.parse(range.endDate) - Date.parse(range.firstDate)) / DAY_MS)
  const db = useDb()

  // 加總用的四張表都要讀完：一次最多回 1000 筆（fetchAll）
  const [paid, refunded, refunding, venues, bookings, closures] = await Promise.all([
    // 金額不符經核實的，收到的是 received_amount（12/07 ACID 檢查 F1；12/08 起後台不做核實，暫時不會出現）
    fetchAll('admin.reports.paid', (a, b) => db.from('payments').select('amount, received_amount').in('status', ['paid', 'refunded']).gte('paid_at', range.from).lt('paid_at', range.to).order('id').range(a, b)),
    fetchAll('admin.reports.refunded', (a, b) => db.from('refunds').select('amount').eq('status', 'succeeded').gte('succeeded_at', range.from).lt('succeeded_at', range.to).order('id').range(a, b)),
    fetchAll('admin.reports.refunding', (a, b) => db.from('refunds').select('amount').in('status', ['processing', 'confirming']).gte('created_at', range.from).lt('created_at', range.to).order('id').range(a, b)),
    db.from('venues').select('id, name, open_hour, close_hour').eq('is_active', true).order('sort_order').order('id'),
    fetchAll('admin.reports.bookings', (a, b) => db.from('bookings').select('venue_id, hours').eq('status', 'paid').gte('date', range.firstDate).lt('date', range.endDate).order('id').range(a, b)),
    fetchAll('admin.reports.closures', (a, b) => db.from('venue_closures').select('venue_id, start_hour, end_hour').gte('date', range.firstDate).lt('date', range.endDate).order('id').range(a, b)),
  ])
  if (venues.error) dbError('admin.reports.venues', venues.error)

  const sum = (rows: { amount: number }[] | null) => (rows ?? []).reduce((total, r) => total + r.amount, 0)
  const hoursBy = <T extends { venue_id: number }>(rows: T[] | null, hours: (row: T) => number) => {
    const map = new Map<number, number>()
    for (const r of rows ?? []) map.set(r.venue_id, (map.get(r.venue_id) ?? 0) + hours(r))
    return map
  }
  const paidHours = hoursBy(bookings, b => b.hours)
  // 暫停開放只扣跟場地目前開放時間重疊的部分（11/30：開放時間可以改了，以前設的暫停可能有一段已經不在開放時間內）
  const hoursOf = new Map((venues.data ?? []).map(v => [v.id, v]))
  const closedHours = hoursBy(closures, (c) => {
    const v = hoursOf.get(c.venue_id)
    return v ? overlapHours(c.start_hour, c.end_hour, v.open_hour, v.close_hour) : 0
  })

  const received = sum(paid.map(p => ({ amount: p.received_amount ?? p.amount })))
  const refundedTotal = sum(refunded)
  return {
    period,
    value,
    received,
    refunded: refundedTotal,
    refunding: sum(refunding),
    net: received - refundedTotal,
    venues: (venues.data ?? []).map((v) => {
      const open = (v.close_hour - v.open_hour) * days - (closedHours.get(v.id) ?? 0)
      const used = paidHours.get(v.id) ?? 0
      return { id: v.id, name: v.name, paid_hours: used, open_hours: Math.max(open, 0), usage_pct: open > 0 ? Math.round((used / open) * 100) : 0 }
    }),
  }
}

/** 一段時間裡收到的錢和筆數（照入帳時間）。付款記錄的「已收款」用這個，跟報表的「收款」同一套算法，數字才會一樣（決策紀錄 12/10） */
export async function receivedBetween(from: string, to: string): Promise<{ received: number, count: number }> {
  const db = useDb()
  const rows = await fetchAll('admin.payments.received', (a, b) => db.from('payments').select('amount, received_amount')
    .in('status', ['paid', 'refunded']).gte('paid_at', from).lt('paid_at', to).order('id').range(a, b))
  return { received: rows.reduce((sum, p) => sum + (p.received_amount ?? p.amount), 0), count: rows.length }
}
