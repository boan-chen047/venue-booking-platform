// GET /api/admin/payments?y=&m=&d=&status=&q=：付款記錄（04 API 表 D2）。
// 每一筆付款一列。要管理者處理的異常直接記在付款上（12/07 ACID 檢查 F1、F9，migration 021）：
//   金額不符（anomaly）、對帳 24 小時還不知道結果（unresolved）標紅；重複付款是等顧客填帳戶退款（金額不符 12/08 起只標紅，不做核實退款）。
// 期間是年、月、日分開查（12/10 需求方確認，跟退款記錄同一套，shared/utils/period.ts）；照「事情發生的時間」分：
//   付款過的照入帳時間（之後退款也留在原本的期間），還沒付款的照建立時間，這段期間發現的異常也列出來（付款可能更早建立）。
// q 打收據編號（R 開頭）就不管期間，直接找那張收據；打姓名（或只打編號的數字）是在期間裡用程式比對，不放進資料庫查詢條件。
// 「已收款」跟報表的「收款」用同一支函式算（receivedBetween），同一段期間的數字會一樣。
import type { AdminPaymentStatus, AdminPayments } from '#shared/types/admin'
import { isAbandonedPayment, lateReturnAdminStatus } from '#shared/utils/latePayment'
import { matchesKeyword } from '#shared/utils/keyword'
import { maskName } from '#shared/utils/mask'
import { parsePeriod, paymentMethodText, periodRange, receiptKeyword } from '#shared/utils/period'
import { todayTaipei } from '#shared/utils/slot'

type Item = AdminPayments['items'][number]
const STATUSES: AdminPaymentStatus[] = ['pending', 'paid', 'failed', 'refunded', 'anomaly', 'confirm_timeout', 'late_checking', 'late_unconfirmed', 'mismatch_refund', 'duplicate', 'unresolved', 'abandoned']
const MAX_ROWS = 1000
const ALERT: AdminPaymentStatus[] = ['anomaly', 'confirm_timeout', 'unresolved']

/** 一筆付款在後台的狀態 */
function adminStatus(p: { status: string, anomaly: string | null, extra_reason: string | null, returned_at: string | null, query_count: number, reconcile_count: number | null }, bookingStatus: string): AdminPaymentStatus {
  // 先被標失敗、補查才發現扣了款而且金額不符的也算（Codex 第 3 輪）
  if ((p.status === 'pending' || p.status === 'failed') && p.anomaly === 'amount_mismatch') return 'anomaly'
  if (p.anomaly === 'unresolved' && (p.status === 'pending' || p.status === 'failed')) return 'unresolved'
  if (p.status === 'paid' && p.extra_reason === 'amount_mismatch') return 'mismatch_refund'
  if (p.status === 'paid' && p.extra_reason === 'duplicate') return 'duplicate'
  // 有被導回（綠界說付款成功）、付款還是待付款、預約已經失效或取消的，依查詢次數分成確認中／未查到付款／付款確認逾時
  const late = lateReturnAdminStatus(bookingStatus, p)
  if (late) return late
  // 沒被導回、對帳查完、預約不再等這筆：放棄付款（12/22）
  if (isAbandonedPayment(bookingStatus, p)) return 'abandoned'
  return p.status as AdminPaymentStatus
}

export default defineEventHandler(async (event): Promise<AdminPayments> => {
  await requireAdmin(event)
  const query = getQuery(event)
  const period = parsePeriod(query, todayTaipei())
  const status = STATUSES.find(s => s === query.status)
  const q = String(query.q ?? '').trim()
  const receiptQ = receiptKeyword(q)
  const byReceipt = receiptQ !== null
  const { from, to } = periodRange(period)
  const db = useDb()

  const COLS = 'id, created_at, paid_at, receipt_no, receipt_customer_name, merchant_trade_no, ecpay_trade_no, payment_type, amount, received_amount, status, returned_at, query_count, reconcile_count, anomaly, anomaly_at, extra_reason, booking:bookings(status, date, start_hour, hours, amount, venue:venues(name), user:users(name, deleted_at))'
  const [paidIn, unpaidIn, flaggedIn, receipts, received] = await Promise.all([
    // 這段期間入帳的
    db.from('payments').select(COLS).gte('paid_at', from).lt('paid_at', to).order('paid_at', { ascending: false }).limit(MAX_ROWS),
    // 還沒入帳、這段期間建立的
    db.from('payments').select(COLS).is('paid_at', null).gte('created_at', from).lt('created_at', to).order('created_at', { ascending: false }).limit(MAX_ROWS),
    // 這段期間發現的異常（付款可能是更早建立的）
    db.from('payments').select(COLS).gte('anomaly_at', from).lt('anomaly_at', to).order('anomaly_at', { ascending: false }).limit(MAX_ROWS),
    // 打收據編號：不管期間（receiptKeyword 只會給 R／F 開頭的數字和「-」，不會帶進 % 或 _）
    byReceipt
      ? db.from('payments').select(COLS).ilike('receipt_no', `%${receiptQ}%`).order('id', { ascending: false }).limit(MAX_ROWS)
      : Promise.resolve({ data: [], error: null }),
    receivedBetween(from, to),
  ])
  for (const [where, r] of Object.entries({ paidIn, unpaidIn, flaggedIn, receipts })) {
    if (r.error) dbError(`admin.payments.${where}`, r.error)
  }

  type Row = NonNullable<typeof paidIn.data>[number]
  const toRow = (p: Row): { item: Item, names: string[] } => {
    const b = p.booking!
    const deleted = !b.user?.name || !!b.user.deleted_at
    const shown = adminStatus(p, b.status)
    // 金額不符：綠界給的金額不是正數時實收記成空的（實收不明），一樣算金額不符
    const mismatch = p.received_amount !== null || p.anomaly === 'amount_mismatch'
    return {
      // 找顧客姓名用的原始姓名，只留在這個函式裡，不回給前端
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
        method: paymentMethodText(p.payment_type),
        status: shown,
      },
    }
  }
  /** 合併幾個查詢的結果：同一筆付款只留一列，新的在上面 */
  const merge = (...lists: (Row[] | null)[]) => {
    const seen = new Map<number, Row>()
    for (const list of lists) for (const p of list ?? []) if (p.booking?.venue) seen.set(p.id, p)
    return [...seen.values()].map(toRow).sort((a, b) => Date.parse(b.item.time) - Date.parse(a.item.time))
  }

  const inPeriod = merge(paidIn.data, unpaidIn.data, flaggedIn.data)
  const rows = byReceipt ? merge(receipts.data) : inPeriod.filter(r => matchesKeyword(q, ...r.names, r.item.receipt_no))
  const matched = rows.filter(r => !status || r.item.status === status).map(r => r.item)
  // 只看這次真的拿來列的查詢：打收據編號時，期間裡的筆數再多也不算超過
  const capped = (byReceipt ? [receipts] : [paidIn, unpaidIn, flaggedIn]).some(r => (r.data ?? []).length >= MAX_ROWS)

  return {
    period,
    by_receipt: byReceipt,
    truncated: capped || matched.length > MAX_ROWS,
    kpi: {
      // 已收款：這段期間入帳的錢（含重複付款、核實後的金額不符；之後退了也算，退款另外在退款記錄）
      received: received.received,
      count: received.count,
      anomalies: inPeriod.filter(r => ALERT.includes(r.item.status)).length,
    },
    items: matched.slice(0, MAX_ROWS),
  }
})
