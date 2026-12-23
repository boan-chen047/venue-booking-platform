// 後台會員資料的預約、付款、退款明細（D4 規則 1）。新的在前，各最多 50 筆，另外回全部幾筆。
// 狀態的說法跟顧客看到的、付款記錄一樣：預約用 displayStatus（過期的待付款是已失效、結束的場次是已完成），付款用 adminPaymentStatus。
import type { AdminUserRecords } from '#shared/types/admin'
import type { RefundStatus } from '#shared/types/status'
import { adminPaymentStatus } from '#shared/utils/adminPayment'
import { displayStatus } from '#shared/utils/bookingSection'

const LIMIT = 50
const SLOT = 'date, start_hour, hours, venue:venues(name)'

interface SlotRow { date: string, start_hour: number, hours: number, venue: { name: string } | null }
const slotOf = (b: SlotRow) => ({ venue: b.venue?.name ?? '', date: b.date, start_hour: b.start_hour, hours: b.hours })
const iso = (t: string) => new Date(t).toISOString()

export async function memberRecords(userId: number, now: Date = new Date()): Promise<AdminUserRecords> {
  const db = useDb()
  const [bookings, payments, refunds, banks] = await Promise.all([
    db.from('bookings').select(`id, created_at, expires_at, status, amount, ${SLOT}`, { count: 'exact' })
      .eq('user_id', userId).order('id', { ascending: false }).limit(LIMIT),
    db.from('payments').select(`id, created_at, paid_at, receipt_no, amount, received_amount, status, returned_at, query_count, reconcile_count, anomaly, extra_reason, booking:bookings!inner(status, ${SLOT})`, { count: 'exact' })
      .eq('booking.user_id', userId).order('id', { ascending: false }).limit(LIMIT),
    db.from('refunds').select(`id, created_at, succeeded_at, refund_receipt_no, bank_code, account_masked, amount, status, booking:bookings!inner(${SLOT})`, { count: 'exact' })
      .eq('booking.user_id', userId).order('id', { ascending: false }).limit(LIMIT),
    db.from('banks').select('code, name'),
  ])
  if (bookings.error) dbError('admin.users.bookings', bookings.error)
  if (payments.error) dbError('admin.users.payments', payments.error)
  if (refunds.error) dbError('admin.users.refunds', refunds.error)
  if (banks.error) dbError('admin.users.banks', banks.error)
  const bankName = new Map((banks.data ?? []).map(b => [b.code, b.name]))

  return {
    bookings: {
      total: bookings.count ?? 0,
      items: (bookings.data ?? []).map(b => ({
        id: b.id, time: iso(b.created_at), amount: b.amount, ...slotOf(b),
        status: displayStatus(b, now),
      })),
    },
    payments: {
      total: payments.count ?? 0,
      items: (payments.data ?? []).map(p => ({
        id: p.id, time: iso(p.paid_at ?? p.created_at), receipt_no: p.receipt_no, amount: p.received_amount ?? p.amount, ...slotOf(p.booking),
        status: adminPaymentStatus(p, p.booking.status),
      })),
    },
    refunds: {
      total: refunds.count ?? 0,
      items: (refunds.data ?? []).map(r => ({
        id: r.id, time: iso(r.succeeded_at ?? r.created_at), refund_receipt_no: r.refund_receipt_no,
        bank: bankName.get(r.bank_code) ?? r.bank_code, account_masked: r.account_masked, amount: r.amount, ...slotOf(r.booking),
        status: r.status as RefundStatus,
      })),
    },
  }
}
