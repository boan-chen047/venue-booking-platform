// GET /api/admin/payments?month=&status=&q=：付款記錄（04 API 表 D2）。
// 每一筆付款一列。要管理者處理的異常直接記在付款上（12/07 ACID 檢查 F1、F9，migration 021）：
//   金額不符（anomaly）、對帳 24 小時還不知道結果（unresolved）標紅；重複付款是等顧客填帳戶退款（金額不符 12/08 起只標紅，不做核實退款）。
// 以前金額不符是另外讀 payment_notifications 再用訂單編號對回去，月底建單、下個月才收到通知的會配不到（Codex 第 1 輪）；
// 現在照「付款建立的月份」或「發現異常的月份」都列得出來。
// q 用收據編號或顧客姓名找；姓名是在這裡用程式比對，不放進資料庫查詢條件。
import type { AdminPaymentStatus, AdminPayments } from '#shared/types/admin'
import { lateReturnAdminStatus } from '#shared/utils/latePayment'
import { maskName } from '#shared/utils/mask'

type Item = AdminPayments['items'][number]
const STATUSES: AdminPaymentStatus[] = ['pending', 'paid', 'failed', 'refunded', 'anomaly', 'confirm_timeout', 'late_checking', 'late_unconfirmed', 'mismatch_refund', 'duplicate', 'unresolved']
const MAX_ROWS = 1000

/** 一筆付款在後台的狀態 */
function adminStatus(p: { status: string, anomaly: string | null, extra_reason: string | null, returned_at: string | null, query_count: number }, bookingStatus: string): AdminPaymentStatus {
  // 先被標失敗、補查才發現扣了款而且金額不符的也算（Codex 第 3 輪）
  if ((p.status === 'pending' || p.status === 'failed') && p.anomaly === 'amount_mismatch') return 'anomaly'
  if (p.anomaly === 'unresolved' && (p.status === 'pending' || p.status === 'failed')) return 'unresolved'
  if (p.status === 'paid' && p.extra_reason === 'amount_mismatch') return 'mismatch_refund'
  if (p.status === 'paid' && p.extra_reason === 'duplicate') return 'duplicate'
  // 有被導回（綠界說付款成功）、付款還是待付款、預約已經失效或取消的，依查詢次數分成確認中／未查到付款／付款確認逾時
  return lateReturnAdminStatus(bookingStatus, p) ?? p.status as AdminPaymentStatus
}

export default defineEventHandler(async (event): Promise<AdminPayments> => {
  await requireAdmin(event)
  const query = getQuery(event)
  const month = monthParam(query.month)
  const status = STATUSES.find(s => s === query.status)
  const q = String(query.q ?? '').trim()
  const { from, to } = monthRange(month)
  const db = useDb()

  const COLS = 'id, created_at, paid_at, receipt_no, receipt_customer_name, merchant_trade_no, ecpay_trade_no, amount, received_amount, status, returned_at, query_count, anomaly, anomaly_at, extra_reason, booking:bookings(status, date, start_hour, hours, amount, venue:venues(name), user:users(name, deleted_at))'
  const [created, flagged] = await Promise.all([
    db.from('payments').select(COLS).gte('created_at', from).lt('created_at', to).order('created_at', { ascending: false }).limit(MAX_ROWS),
    // 這個月發現的異常，付款是上個月以前建立的
    db.from('payments').select(COLS).gte('anomaly_at', from).lt('anomaly_at', to).lt('created_at', from).limit(MAX_ROWS),
  ])
  if (created.error) dbError('admin.payments.list', created.error)
  if (flagged.error) dbError('admin.payments.flagged', flagged.error)

  // 找顧客姓名用的原始姓名，只留在這個函式裡，不回給前端
  const rows: { item: Item, names: string[] }[] = [...(created.data ?? []), ...(flagged.data ?? [])].filter(p => p.booking?.venue).map((p) => {
    const b = p.booking!
    const deleted = !b.user?.name || !!b.user.deleted_at
    const shown = adminStatus(p, b.status)
    // 金額不符：綠界給的金額不是正數時實收記成空的（實收不明），一樣算金額不符
    const mismatch = p.received_amount !== null || p.anomaly === 'amount_mismatch'
    return {
      names: [b.user?.name ?? '', p.receipt_customer_name ?? ''],
      item: {
        key: `p${p.id}`,
        payment_id: p.id,
        // 異常照發現的時間、付款照付款時間、還沒付款照建立時間
        time: new Date((shown === 'anomaly' || shown === 'unresolved' ? p.anomaly_at : null) ?? p.paid_at ?? p.created_at).toISOString(),
        receipt_no: p.receipt_no,
        customer: customerLabel(b.user),
        receipt_name: deleted && p.receipt_customer_name ? maskName(p.receipt_customer_name) : null,
        venue: b.venue!.name,
        date: b.date,
        start_hour: b.start_hour,
        hours: b.hours,
        merchant_trade_no: p.merchant_trade_no,
        // 金額不符的顯示綠界實際收到的，下面另外寫資料庫的金額
        amount: p.received_amount ?? p.amount,
        expected_amount: mismatch ? p.amount : null,
        // 金額不符時綠界實收的金額；空的是實收不明（綠界給的金額不是正數）
        received_amount: mismatch ? p.received_amount : null,
        ecpay_trade_no: p.ecpay_trade_no,
        status: shown,
      },
    }
  })

  // KPI 只算這個月建立的付款；上個月建立、這個月才發現異常的只列出來，已收款算在建立的那個月（不重複算，agy 第 3 輪）
  const createdIds = new Set((created.data ?? []).map(p => p.id))
  const all = rows.map(r => r.item)
  const ofMonth = all.filter(i => createdIds.has(i.payment_id))
  const items = rows
    .filter(r => !status || r.item.status === status)
    .filter(r => !q || r.item.receipt_no?.includes(q) || r.names.some(n => n.includes(q)))
    .map(r => r.item)
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))

  // 已收款：這個月建立、錢確實收到的（含重複付款、核實後的金額不符；之後退了也算，退款另外在退款記錄）
  const received = ofMonth.filter(i => ['paid', 'refunded', 'duplicate', 'mismatch_refund'].includes(i.status))
  return {
    month,
    kpi: {
      received: received.reduce((sum, i) => sum + i.amount, 0),
      count: received.length,
      anomalies: all.filter(i => i.status === 'anomaly' || i.status === 'confirm_timeout' || i.status === 'unresolved').length,
    },
    items,
  }
})
