// GET /api/admin/refunds?month=&status=：退款記錄（04 API 表 D3）。
// 帳號只回遮罩後的；確認中超過 30 分鐘的標記 stale，畫面上標紅請管理者處理。
import type { AdminRefunds } from '#shared/types/admin'
import type { RefundStatus } from '#shared/types/status'

const STATUSES: RefundStatus[] = ['processing', 'confirming', 'succeeded', 'failed']
const STALE_MS = 30 * 60e3

export default defineEventHandler(async (event): Promise<AdminRefunds> => {
  await requireAdmin(event)
  const query = getQuery(event)
  const month = monthParam(query.month)
  const status = STATUSES.find(s => s === query.status)
  const { from, to } = monthRange(month)
  const db = useDb()

  let list = db.from('refunds')
    .select('id, created_at, amount, status, failure_reason, bank_code, account_masked, refund_receipt_no, confirming_since, payment:payments(receipt_no), booking:bookings(user:users(name, deleted_at))')
    .gte('created_at', from).lt('created_at', to).order('created_at', { ascending: false }).limit(1000)
  if (status) list = list.eq('status', status)

  const [refunds, banks] = await Promise.all([list, db.from('banks').select('code, name')])
  if (refunds.error) dbError('admin.refunds.list', refunds.error)
  if (banks.error) dbError('admin.refunds.banks', banks.error)

  const bankName = new Map((banks.data ?? []).map(b => [b.code, b.name]))
  const now = Date.now()

  return {
    month,
    items: (refunds.data ?? []).map(r => ({
      id: r.id,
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
    })),
  }
})
