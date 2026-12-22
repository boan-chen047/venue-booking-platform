// GET /api/admin/refunds?y=&m=&d=&status=&q=：退款記錄（04 API 表 D3）。
// 帳號只回遮罩後的；確認中超過 30 分鐘的標記 stale，畫面上標紅請管理者處理。
// todo 是「要處理」分頁（12/08）：不看期間與狀態篩選，要追的可能是上個月的，照月份篩會漏掉。
// 「全部記錄」的期間是年、月、日分開查（12/10 需求方確認，跟付款記錄同一套，shared/utils/period.ts）；照錢真的動的時間分：
//   退款成功的照轉帳成功的時間，其他（處理中、確認中、失敗）照申請時間。
// q 打收據編號（退款收據 F、原付款收據 R 開頭）就不管期間，直接找；打姓名（或只打編號的數字）是在期間裡用程式比對，不放進資料庫查詢條件。
import type { AdminRefunds, AdminRefundTodo } from '#shared/types/admin'
import type { RefundStatus } from '#shared/types/status'
import { matchesKeyword } from '#shared/utils/keyword'
import { parsePeriod, periodRange, receiptKeyword } from '#shared/utils/period'
import { todayTaipei } from '#shared/utils/slot'

type Item = AdminRefunds['items'][number]
const STATUSES: RefundStatus[] = ['processing', 'confirming', 'succeeded', 'failed']
const STALE_MS = 30 * 60e3
const MAX_ROWS = 1000
const STALE_NOTE = '確認中超過 30 分鐘'

export default defineEventHandler(async (event): Promise<AdminRefunds> => {
  await requireAdmin(event)
  const query = getQuery(event)
  const period = parsePeriod(query, todayTaipei())
  const status = STATUSES.find(s => s === query.status)
  const q = String(query.q ?? '').trim()
  const receiptQ = receiptKeyword(q)
  const byReceipt = receiptQ !== null
  const { from, to } = periodRange(period)
  const db = useDb()

  const COLS = 'id, created_at, succeeded_at, amount, status, failure_reason, bank_code, account_masked, refund_receipt_no, confirming_since, payment:payments!inner(receipt_no), booking:bookings(user:users(name, deleted_at))'
  const empty = Promise.resolve({ data: [], error: null })
  const [succeededIn, othersIn, receipts, banks] = await Promise.all([
    // 這段期間轉帳成功的
    db.from('refunds').select(COLS).eq('status', 'succeeded').gte('succeeded_at', from).lt('succeeded_at', to).order('succeeded_at', { ascending: false }).limit(MAX_ROWS),
    // 還沒成功（處理中、確認中、失敗）、這段期間申請的
    db.from('refunds').select(COLS).neq('status', 'succeeded').gte('created_at', from).lt('created_at', to).order('created_at', { ascending: false }).limit(MAX_ROWS),
    // 打收據編號：不管期間（receiptKeyword 只會給 R／F 開頭的數字和「-」，不會帶進 % 或 _）
    receiptQ === null
      ? empty
      : receiptQ.startsWith('F')
        ? db.from('refunds').select(COLS).ilike('refund_receipt_no', `%${receiptQ}%`).order('id', { ascending: false }).limit(MAX_ROWS)
        : db.from('refunds').select(COLS).ilike('payment.receipt_no', `%${receiptQ}%`).order('id', { ascending: false }).limit(MAX_ROWS),
    db.from('banks').select('code, name'),
  ])
  for (const [where, r] of Object.entries({ succeededIn, othersIn, receipts, banks })) {
    if (r.error) dbError(`admin.refunds.${where}`, r.error)
  }

  const bankName = new Map((banks.data ?? []).map(b => [b.code, b.name]))
  const now = Date.now()
  type Row = NonNullable<typeof succeededIn.data>[number]
  const toRow = (r: Row): { item: Item, name: string } => ({
    // 找顧客姓名用的原始姓名，只留在這個函式裡，不回給前端
    name: r.booking?.user?.name ?? '',
    item: {
      id: r.id,
      // 退款成功的照轉帳成功的時間，其他照申請時間（跟期間的分法一樣）
      time: new Date((r.status === 'succeeded' ? r.succeeded_at : null) ?? r.created_at).toISOString(),
      created_at: new Date(r.created_at).toISOString(),
      customer: customerLabel(r.booking?.user),
      payment_receipt_no: r.payment?.receipt_no ?? null,
      refund_receipt_no: r.refund_receipt_no,
      bank: bankName.get(r.bank_code) ?? r.bank_code,
      account_masked: r.account_masked,
      amount: r.amount,
      status: r.status as RefundStatus,
      failure_reason: r.failure_reason,
      stale: r.status === 'confirming' && !!r.confirming_since && now - Date.parse(r.confirming_since) > STALE_MS,
    },
  })
  /** 合併幾個查詢的結果：同一筆退款只留一列，新的在上面 */
  const merge = (...lists: (Row[] | null)[]) => {
    const seen = new Map<number, Row>()
    for (const list of lists) for (const r of list ?? []) seen.set(r.id, r)
    return [...seen.values()].map(toRow).sort((a, b) => Date.parse(b.item.time) - Date.parse(a.item.time) || b.item.id - a.item.id)
  }

  const rows = byReceipt ? merge(receipts.data) : merge(succeededIn.data, othersIn.data).filter(r => matchesKeyword(q, r.name, r.item.refund_receipt_no, r.item.payment_receipt_no))
  const matched = rows.filter(r => !status || r.item.status === status).map(r => r.item)
  // 只看這次真的拿來列的查詢：打收據編號時，期間裡的筆數再多也不算超過
  const capped = (byReceipt ? [receipts] : [succeededIn, othersIn]).some(r => (r.data ?? []).length >= MAX_ROWS)

  return {
    period,
    by_receipt: byReceipt,
    truncated: capped || matched.length > MAX_ROWS,
    todo: await listTodo(now),
    items: matched.slice(0, MAX_ROWS),
  }
})

const FAILURE_NOTE: Record<string, string> = {
  invalid_account: '帳號有誤，等顧客修改',
  retry_limit: '重轉 3 次都沒成功，等顧客修改',
  not_transferred: '沒轉出去，等系統重轉',
}

/** 「要處理」分頁：退款失敗、待退款、確認中超過 30 分鐘、金額不符，最舊的在最上面 */
async function listTodo(now: number): Promise<AdminRefundTodo[]> {
  const db = useDb()
  const USER = 'user:users(name, deleted_at)'
  const [open, pendingBookings, duplicates, mismatches] = await Promise.all([
    // 失敗、確認中的退款
    db.from('refunds').select(`id, payment_id, created_at, amount, status, failure_reason, confirming_since, booking:bookings(${USER})`)
      .in('status', ['failed', 'confirming']).order('id').limit(1000),
    // 待退款：付款晚到、預約沒成立，顧客還沒填退款帳戶（填了預約就變成取消中，見 migration 021 request_refund）
    db.from('bookings').select(`id, amount, paid_at, created_at, ${USER}`).eq('status', 'refund_pending').order('id').limit(1000),
    // 重複付款，還沒有任何退款記錄（顧客還沒填帳戶）
    db.from('payments').select(`id, amount, paid_at, created_at, refunds(id), booking:bookings(${USER})`)
      .eq('status', 'paid').eq('extra_reason', 'duplicate').order('id').limit(1000),
    // 金額不符（待付款、付款失敗的才算；已核實的 12/08 起不會出現）
    db.from('payments').select(`id, amount, received_amount, anomaly_at, created_at, booking:bookings(${USER})`)
      .eq('anomaly', 'amount_mismatch').in('status', ['pending', 'failed']).order('id').limit(1000),
  ])
  if (open.error) dbError('admin.refunds.todo.open', open.error)
  if (pendingBookings.error) dbError('admin.refunds.todo.pending', pendingBookings.error)
  if (duplicates.error) dbError('admin.refunds.todo.duplicate', duplicates.error)
  if (mismatches.error) dbError('admin.refunds.todo.mismatch', mismatches.error)

  // 失敗的退款，同一筆付款後來又有新的退款（顧客改了帳戶、或系統重轉）就不用處理了
  const failed = (open.data ?? []).filter(r => r.status === 'failed')
  const newer = new Set<number>()
  if (failed.length) {
    const { data, error } = await db.from('refunds').select('id, payment_id').in('payment_id', [...new Set(failed.map(r => r.payment_id))])
    if (error) dbError('admin.refunds.todo.newer', error)
    for (const r of failed) if ((data ?? []).some(x => x.payment_id === r.payment_id && x.id > r.id)) newer.add(r.id)
  }

  const iso = (t: string | null, fallback: string) => new Date(t ?? fallback).toISOString()
  const todo: AdminRefundTodo[] = []
  for (const r of open.data ?? []) {
    const stale = r.status === 'confirming' && !!r.confirming_since && now - Date.parse(r.confirming_since) > STALE_MS
    if (r.status === 'confirming' && !stale) continue
    if (r.status === 'failed' && newer.has(r.id)) continue
    todo.push({
      key: `r${r.id}`,
      kind: stale ? 'stale' : 'failed',
      refund_id: r.id,
      time: iso(r.created_at, r.created_at),
      customer: customerLabel(r.booking?.user),
      amount: r.amount,
      expected_amount: null,
      note: stale ? STALE_NOTE : FAILURE_NOTE[r.failure_reason ?? ''] ?? '退款失敗',
    })
  }
  for (const b of pendingBookings.data ?? []) {
    todo.push({ key: `b${b.id}`, kind: 'pending', refund_id: null, time: iso(b.paid_at, b.created_at), customer: customerLabel(b.user), amount: b.amount, expected_amount: null, note: '付款晚到、預約沒成立，還沒填退款帳戶' })
  }
  for (const p of duplicates.data ?? []) {
    if (p.refunds.length) continue
    todo.push({ key: `p${p.id}`, kind: 'pending', refund_id: null, time: iso(p.paid_at, p.created_at), customer: customerLabel(p.booking?.user), amount: p.amount, expected_amount: null, note: '重複付款，還沒填退款帳戶' })
  }
  for (const p of mismatches.data ?? []) {
    todo.push({ key: `m${p.id}`, kind: 'mismatch', refund_id: null, time: iso(p.anomaly_at, p.created_at), customer: customerLabel(p.booking?.user), amount: p.received_amount, expected_amount: p.amount, note: p.received_amount === null ? '綠界實收不明，未退款' : '未退款' })
  }
  return todo.sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
}
