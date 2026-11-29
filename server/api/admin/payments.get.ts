// GET /api/admin/payments?month=&status=&q=：付款記錄（04 API 表 D2）。
// 除了每一筆付款，綠界通知的金額跟資料庫對不上的「異常」也列在這裡（狀態 anomaly），讓管理者看得到。
// q 用收據編號或顧客姓名找；姓名是在這裡用程式比對，不放進資料庫查詢條件。
import type { AdminPaymentStatus, AdminPayments } from '#shared/types/admin'
import { lateReturnAdminStatus } from '#shared/utils/latePayment'
import { maskName } from '#shared/utils/mask'

type Item = AdminPayments['items'][number]
const STATUSES: AdminPaymentStatus[] = ['pending', 'paid', 'failed', 'refunded', 'anomaly', 'confirm_timeout', 'late_checking', 'late_unconfirmed']
const MAX_ROWS = 1000

export default defineEventHandler(async (event): Promise<AdminPayments> => {
  await requireAdmin(event)
  const query = getQuery(event)
  const month = monthParam(query.month)
  const status = STATUSES.find(s => s === query.status)
  const q = String(query.q ?? '').trim()
  const { from, to } = monthRange(month)
  const db = useDb()

  const BOOKING = 'booking:bookings(status, date, start_hour, hours, amount, venue:venues(name), user:users(name, deleted_at))'
  const [payments, notices] = await Promise.all([
    db.from('payments').select(`id, created_at, paid_at, receipt_no, receipt_customer_name, merchant_trade_no, amount, status, returned_at, query_count, ${BOOKING}`)
      .gte('created_at', from).lt('created_at', to).order('created_at', { ascending: false }).limit(MAX_ROWS),
    db.from('payment_notifications').select('id, received_at, merchant_trade_no, payload')
      .eq('invalid_reason', 'amount_mismatch').gte('received_at', from).lt('received_at', to).limit(MAX_ROWS),
  ])
  if (payments.error) dbError('admin.payments.list', payments.error)
  if (notices.error) dbError('admin.payments.notices', notices.error)

  // 找顧客姓名用的原始姓名，只留在這個函式裡，不回給前端
  const rows: { item: Item, names: string[] }[] = (payments.data ?? []).filter(p => p.booking?.venue).map((p) => {
    const b = p.booking!
    const deleted = !b.user?.name || !!b.user.deleted_at
    return {
      names: [b.user?.name ?? '', p.receipt_customer_name ?? ''],
      item: {
        key: `p${p.id}`,
        time: new Date(p.paid_at ?? p.created_at).toISOString(),
        receipt_no: p.receipt_no,
        customer: customerLabel(b.user),
        receipt_name: deleted && p.receipt_customer_name ? maskName(p.receipt_customer_name) : null,
        venue: b.venue!.name,
        date: b.date,
        start_hour: b.start_hour,
        hours: b.hours,
        merchant_trade_no: p.merchant_trade_no,
        amount: p.amount,
        expected_amount: null,
        // 有被導回（綠界說付款成功）、付款還是待付款、預約已經失效的，依查詢次數分成確認中／未查到付款／付款確認逾時
        // （付款確認中查了 3 次都沒付，migration 010）。用現有欄位判斷，不另外加欄位；規則在 shared/utils/latePayment.ts
        status: lateReturnAdminStatus(b.status, p) ?? p.status as AdminPaymentStatus,
      },
    }
  })

  // 異常通知：通知裡的金額（綠界的 TradeAmt）跟預約金額不一樣。用訂單編號對回是哪一筆付款
  const byTradeNo = new Map(rows.map(r => [r.item.merchant_trade_no, r]))
  for (const n of notices.data ?? []) {
    const base = byTradeNo.get(n.merchant_trade_no)
    if (!base) continue
    const payload = n.payload as Record<string, unknown> | null
    rows.push({
      names: base.names,
      item: {
        ...base.item,
        key: `n${n.id}`,
        time: new Date(n.received_at).toISOString(),
        receipt_no: null,
        amount: Number(payload?.TradeAmt) || 0,
        expected_amount: base.item.amount,
        status: 'anomaly',
      },
    })
  }

  const all = rows.map(r => r.item)
  const items = rows
    .filter(r => !status || r.item.status === status)
    .filter(r => !q || r.item.receipt_no?.includes(q) || r.names.some(n => n.includes(q)))
    .map(r => r.item)
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))

  const received = all.filter(i => i.status === 'paid' || i.status === 'refunded')
  return {
    month,
    kpi: {
      received: received.reduce((sum, i) => sum + i.amount, 0),
      count: received.length,
      anomalies: all.filter(i => i.status === 'anomaly' || i.status === 'confirm_timeout').length,
    },
    items,
  }
})
