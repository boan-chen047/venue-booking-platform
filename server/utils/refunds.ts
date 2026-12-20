// 退款轉帳與確認（04 狀態圖 3、循序圖 4，功能 C4）。取消、填帳戶、查詢結果都走這裡，退款的規則只有一份。
import { queryTransfer, transfer, type TransferResult } from './bank'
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

/** 轉帳最多等多久（12/07 ACID 檢查 F10）：遠小於「處理中卡 2 分鐘就改查詢」的 PROCESSING_STALE_MS。
 * 逾時只代表這邊不等了；那個序號之後能不能再轉，由銀行那邊「查詢會封住還沒收到的序號」保證（bank.ts） */
const TRANSFER_TIMEOUT_MS = 15_000

/** 送出一筆處理中的退款：轉帳，依銀行的回覆改成成功、失敗或確認中 */
export async function sendRefund(refundId: number, bankCode: string, account: string, amount: number): Promise<RefundOutcome> {
  const db = useDb()
  let timer: ReturnType<typeof setTimeout> | undefined
  const r = await Promise.race([
    // 逾時之後原本的轉帳如果才出錯，也要接住（agy 第 3 輪）；結果一樣當成確認中，之後向銀行查
    transfer({ ref: String(refundId), bankCode, account, amount }).catch((e: unknown): TransferResult => {
      console.error('[refund] transfer', refundId, e)
      return { kind: 'timeout' }
    }),
    new Promise<TransferResult>((resolve) => {
      timer = setTimeout(() => resolve({ kind: 'timeout' }), TRANSFER_TIMEOUT_MS)
    }),
  ]).finally(() => clearTimeout(timer))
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
  // 逾時；或 rejected：這個序號已經被查詢封住（查詢那邊會把它記成沒轉出、自動重轉），這筆照確認中顯示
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

/**
 * 確認中已經滿 30 分鐘：系統不再自動向銀行查詢，交給管理者在後台「重新查詢」（C4-Q2）。
 * 顧客的退款頁看到這個就停止每 3 秒的詢問，改成請顧客稍後再看（12/17，原本的已知問題：結果頁還會轉 1 分鐘）。
 * 跟 shouldConfirm 的 30 分鐘是同一條線：這裡是 true 的，shouldConfirm 一定是 false（後台重新查詢除外）。
 */
export function autoCheckStopped(f: { status: string, confirming_since: string | null }, now: number = Date.now()): boolean {
  return f.status === 'confirming' && !!f.confirming_since && now - Date.parse(f.confirming_since) >= CONFIRM_GIVE_UP_MS
}

/**
 * 這筆還沒有結果的退款，現在該不該向銀行查詢。
 * ignoreGiveUp：後台「重新查詢」用，不受 30 分鐘的限制，但一樣要改成確認中滿 5 秒才查（F12：不能在轉帳剛送出時去查）
 */
export function shouldConfirm(f: OpenRefund, now: number = Date.now(), ignoreGiveUp = false): boolean {
  if (f.status === 'processing') return now - Date.parse(f.created_at) >= PROCESSING_STALE_MS
  if (f.status !== 'confirming' || !f.confirming_since) return false
  const since = Date.parse(f.confirming_since)
  return now - since >= CONFIRM_AFTER_MS && (ignoreGiveUp || now - since < CONFIRM_GIVE_UP_MS)
}

/**
 * 向銀行查詢一筆確認中（或卡在處理中）的退款：
 *   卡在處理中 → 先改成確認中，接著查（卡滿 2 分鐘才會走到這裡，原本的轉帳早就逾時了）
 *   已轉出     → 退款成功
 *   帳號有誤   → 退款失敗，等顧客修改帳戶（F11：轉帳時的結果銀行有存，寫回前中斷也查得到，不會誤走自動重轉）
 *   沒轉出去   → 舊的記為失敗，用同一個帳戶建立新的一筆再轉（最多自動重轉 3 次，之後就是退款失敗）。
 *               「沒轉出去」包含銀行還沒收到這個序號：查詢會把序號封住，之後原本的轉帳到了也不會轉，換新序號不會退兩次
 *   沒有回覆   → 維持確認中，下次再查（滿 30 分鐘就不再自動查，見 shouldConfirm）
 * 退款結果頁的 POST /api/bookings/{id}/refund-check、每分鐘的排程、後台「重新查詢」都用這個函式。
 * adminId：後台重新查詢時帶，有改到狀態的話資料庫在同一個交易寫操作紀錄（F12）。
 *
 * 兩個請求同時查同一筆時，後到的那個在資料庫會被擋下（INVALID_STATE：已經有結果了）；結果已經由先到的寫好，直接結束。
 * 回傳這次的結果：changed 有改到狀態、waiting 還沒有結果
 */
export async function confirmRefund(f: OpenRefund, adminId: number | null = null): Promise<'changed' | 'waiting'> {
  const db = useDb()
  if (f.status === 'processing') {
    // 處理中卡滿 2 分鐘（PROCESSING_STALE_MS）才會走到這裡：轉帳最多等 15 秒（TRANSFER_TIMEOUT_MS），原本的轉帳不會還在路上；
    // 就算還在路上，下面的查詢也會先把還沒收到的序號封住，它到了也不會轉。所以同一輪改成確認中就接著查（02 圖 9B，規則不變）
    const { error } = await db.rpc('mark_refund_confirming', { p_refund_id: f.id })
    if (error) dbError('mark_refund_confirming', error)
  }

  const q = await queryTransfer(String(f.id))
  if (q.kind === 'no_answer') {
    const { error } = await db.rpc('touch_refund_check', { p_refund_id: f.id })
    if (error) dbError('touch_refund_check', error)
    return 'waiting'
  }
  if (q.kind === 'transferred') {
    const { error } = await db.rpc('complete_refund', { p_refund_id: f.id, p_transfer_ref: q.transferRef, p_admin_id: adminId ?? undefined })
    if (error && error.message !== 'INVALID_STATE') dbError('complete_refund', error)
    return 'changed'
  }
  if (q.kind === 'invalid_account') {
    const { error } = await db.rpc('fail_refund', { p_refund_id: f.id, p_reason: 'invalid_account', p_admin_id: adminId ?? undefined })
    if (error) dbError('fail_refund', error)
    return 'changed'
  }

  const { data: row, error: readError } = await db.from('refunds').select('bank_code, account_no').eq('id', f.id).single()
  if (readError) dbError('refund.account', readError)
  const { data: newId, error } = await db.rpc('retry_refund', { p_refund_id: f.id, p_admin_id: adminId ?? undefined })
  if (error) {
    if (error.message === 'INVALID_STATE') return 'changed'
    dbError('retry_refund', error)
  }
  if (newId === null || !row.account_no) return 'changed' // 重轉 3 次都沒轉出去：退款失敗（retry_limit），等顧客修改帳戶
  await sendRefund(newId, row.bank_code, row.account_no, f.amount)
  return 'changed'
}
