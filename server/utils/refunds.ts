// 退款轉帳與確認（04 狀態圖 3、循序圖 4，功能 C4）。取消、填帳戶、查詢結果都走這裡，退款的規則只有一份。
import { queryTransfer, transfer } from './bank'
import { accountLengths, lengthsText, maskAccount, normalizeAccount } from '#shared/utils/bankAccount'

/** 轉帳逾時後，等多久才向銀行查詢：銀行可能還在處理，馬上查常常還沒有結果 */
export const CONFIRM_AFTER_MS = 5_000
/** 確認中超過這麼久還沒有結果，就不再自動查詢，改由管理者在後台按「重新查詢」（C4-Q2） */
export const CONFIRM_GIVE_UP_MS = 30 * 60e3
/** 處理中超過這麼久還沒有結果：轉帳途中後端中斷了，當成確認中處理（04 狀態圖 3 的 11/13 決定） */
export const PROCESSING_STALE_MS = 2 * 60e3

export type RefundOutcome = 'succeeded' | 'failed' | 'confirming'

/** 422 INVALID_BANK_ACCOUNT，附上給顧客看的原因 */
function invalidAccount(message: string): never {
  throw createError({ statusCode: 422, statusMessage: 'INVALID_BANK_ACCOUNT', data: { code: 'INVALID_BANK_ACCOUNT', message } })
}

/**
 * 檢查顧客送來的退款帳戶（畫面上已經檢查過，這裡再檢查一次：有人可能繞過畫面直接送）。
 * 規則跟畫面同一份（shared/utils/bankAccount.ts）。回傳整理過的帳號和遮罩後的帳號。
 * 帳號不加密，跟退款記錄一起存（11/27 決定：銀行那一側不是這個專案的重點）。
 */
export async function checkAccount(body: unknown): Promise<{ bankCode: string, account: string, masked: string }> {
  const b = (body ?? {}) as { bank_code?: unknown, account_no?: unknown }
  if (typeof b.bank_code !== 'string' || typeof b.account_no !== 'string') invalidAccount('請填寫退款的銀行和帳號。')
  const { data: bank, error } = await useDb().from('banks').select('code, name, account_lengths').eq('code', b.bank_code).eq('is_active', true).maybeSingle()
  if (error) dbError('refund.bank', error)
  if (!bank) invalidAccount('查無此銀行代號。')
  const account = normalizeAccount(b.account_no)
  if (!account) invalidAccount('帳號只能是數字。')
  const lengths = accountLengths(bank)
  if (!lengths.includes(account.length)) invalidAccount(`${bank.name}的帳號是 ${lengthsText(lengths)}，你填了 ${account.length} 碼。`)
  return { bankCode: bank.code, account, masked: maskAccount(account) }
}

/** 送出一筆處理中的退款：轉帳，依銀行的回覆改成成功、失敗或確認中 */
export async function sendRefund(refundId: number, bankCode: string, account: string, amount: number): Promise<RefundOutcome> {
  const db = useDb()
  const r = await transfer({ ref: String(refundId), bankCode, account, amount })
  if (r.kind === 'success') {
    const { error } = await db.rpc('complete_refund', { p_refund_id: refundId, p_transfer_ref: r.transferRef })
    if (error) dbError('complete_refund', error)
    return 'succeeded'
  }
  if (r.kind === 'invalid_account') {
    const { error } = await db.rpc('fail_refund', { p_refund_id: refundId, p_reason: 'invalid_account' })
    if (error) dbError('fail_refund', error)
    return 'failed'
  }
  const { error } = await db.rpc('mark_refund_confirming', { p_refund_id: refundId })
  if (error) dbError('mark_refund_confirming', error)
  return 'confirming'
}

export interface OpenRefund {
  id: number
  status: string
  amount: number
  created_at: string
  confirming_since: string | null
}

/** 這筆還沒有結果的退款，現在該不該向銀行查詢 */
export function shouldConfirm(f: OpenRefund, now: number = Date.now()): boolean {
  if (f.status === 'processing') return now - Date.parse(f.created_at) >= PROCESSING_STALE_MS
  if (f.status !== 'confirming' || !f.confirming_since) return false
  const since = Date.parse(f.confirming_since)
  return now - since >= CONFIRM_AFTER_MS && now - since < CONFIRM_GIVE_UP_MS
}

/**
 * 向銀行查詢一筆確認中（或卡在處理中）的退款：
 *   已轉出   → 退款成功
 *   沒轉出去 → 舊的記為失敗，用同一個帳戶建立新的一筆再轉（最多自動重轉 3 次，之後就是退款失敗）
 *   沒有回覆 → 維持確認中，下次再查（滿 30 分鐘就不再自動查，見 shouldConfirm）
 * 退款結果頁每 3 秒呼叫的 POST /api/bookings/{id}/refund-check、每分鐘的排程 API（/api/cron/confirm-refunds）都用這個函式。
 *
 * 兩個請求同時查同一筆（顧客開了兩個分頁）時，後到的那個在資料庫會被擋下（INVALID_STATE：已經有結果了）；
 * 這不是錯誤，結果已經由先到的寫好，所以直接結束。
 */
export async function confirmRefund(f: OpenRefund): Promise<void> {
  const db = useDb()
  if (f.status === 'processing') {
    const { error } = await db.rpc('mark_refund_confirming', { p_refund_id: f.id })
    if (error) dbError('mark_refund_confirming', error)
  }

  const q = await queryTransfer(String(f.id))
  if (q.kind === 'no_answer') return
  if (q.kind === 'transferred') {
    const { error } = await db.rpc('complete_refund', { p_refund_id: f.id, p_transfer_ref: q.transferRef })
    if (error && error.message !== 'INVALID_STATE') dbError('complete_refund', error)
    return
  }

  const { data: row, error: readError } = await db.from('refunds').select('bank_code, account_no').eq('id', f.id).single()
  if (readError) dbError('refund.account', readError)
  const { data: newId, error } = await db.rpc('retry_refund', { p_refund_id: f.id })
  if (error) {
    if (error.message === 'INVALID_STATE') return
    dbError('retry_refund', error)
  }
  if (newId === null || !row.account_no) return // 重轉 3 次都沒轉出去：退款失敗（retry_limit），等顧客修改帳戶
  await sendRefund(newId, row.bank_code, row.account_no, f.amount)
}
