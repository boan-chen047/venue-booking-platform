// 預約已失效、付款還沒有結果的判斷（功能清單第 19 題擴大到「有被導回」的付款）。
// 排程、預約明細／列表、後台付款記錄都用這裡，規則只寫一份。
//
// 情況：顧客進了綠界，付款期限（15 分鐘）先到了，排程把預約改成已失效；之後顧客付完款被導回、綠界通知又沒到。
// 錢可能已經扣了，所以照 C1-2 規則 7 的補充：付款建立後第 20、40 分鐘各向綠界查一次，查到已付款就照晚到的付款處理。
// 兩次都查到「還沒付款」就停止主動查詢；之後綠界通知到了照樣入帳。

/** 預約已失效、付款還沒結果：從付款建立的時間起，第幾分鐘向綠界查詢（有沒有被導回都一樣） */
export const EXPIRED_QUERY_MINUTES = [20, 40]

/** 付款確認中查了幾次還沒付就讓預約失效（server/utils/scheduled.ts 的 CONFIRMING_QUERY_MINUTES 的長度） */
export const CONFIRMING_QUERY_LIMIT = 3

/** 對帳的次數：server/utils/scheduled.ts 的 RECONCILE_MINUTES（第 2、24 小時）的長度，也是資料庫 finish_reconcile 的 2 */
export const RECONCILE_LIMIT = 2

/** 判斷要用到的付款欄位 */
export interface PaymentCheckFields {
  status: string
  returned_at: string | null
  query_count: number
}

/**
 * 這筆付款是不是「預約已失效（或已取消）後才被導回、還在向綠界確認」。
 * bookingStatus 要傳資料庫裡的原始狀態：待付款但期限剛過、排程還沒處理的（原始狀態還是 pending）不算，
 * 那種還沒失效，也不會被這條排程查到。
 */
export function isLateReturnChecking(bookingStatus: string, p: PaymentCheckFields): boolean {
  return ENDED.has(bookingStatus) && p.status === 'pending' && p.returned_at !== null && p.query_count < EXPIRED_QUERY_MINUTES.length
}

/**
 * 預約已經結束、但付款可能還在路上的狀態：已失效，和已取消（12/07 ACID 檢查 F4：顧客在綠界頁面還沒刷卡時，
 * 從另一個分頁取消了待付款，之後才刷卡被導回。以前排程不查已取消的，畫面上也看不到「付款結果確認中」）
 */
const ENDED = new Set(['expired', 'cancelled'])

/**
 * 這筆預約有沒有「還在確認」的付款（顧客按過兩次前往付款，就有兩筆付款）。
 * 三個條件要在同一筆付款上同時成立：不能一筆有導回、另一筆還沒查完就算數。
 */
export function hasLateReturnChecking(bookingStatus: string, payments: PaymentCheckFields[]): boolean {
  return payments.some(p => isLateReturnChecking(bookingStatus, p))
}

/**
 * 後台付款記錄：預約已失效、有被導回（綠界說付款成功）、付款還是待付款的，依查詢次數分三種：
 *   late_checking     查不到 2 次：還在確認
 *   late_unconfirmed  查了 2 次都沒付：未查到付款（不代表確定沒扣款，所以不併進「還沒付款」）
 *   confirm_timeout   查滿 3 次：原本「付款確認中」查了 3 次都沒付、被排程改成失效的（migration 010），標紅
 * 其他情況回 null，照付款本身的狀態顯示。
 */
export function lateReturnAdminStatus(bookingStatus: string, p: PaymentCheckFields): 'late_checking' | 'late_unconfirmed' | 'confirm_timeout' | null {
  if (!ENDED.has(bookingStatus) || p.status !== 'pending' || p.returned_at === null) return null
  if (p.query_count >= CONFIRMING_QUERY_LIMIT) return 'confirm_timeout'
  if (p.query_count >= EXPIRED_QUERY_MINUTES.length) return 'late_unconfirmed'
  return 'late_checking'
}

/** 預約還在等付款結果的狀態：待付款、付款確認中。其他狀態（失效、取消、已由別筆付款成立…）都不再等這筆付款 */
const WAITING = new Set(['pending', 'payment_confirming'])

/**
 * 後台付款記錄的「放棄付款」（12/22 使用者決定）：顧客開了綠界付款頁、沒付就離開，這筆付款不會再有結果。
 *   付款還是待付款、顧客沒有被導回（綠界沒說付款成功）、兩次對帳都查完了、預約已經不在等這筆付款
 * 只是顯示：資料照樣是待付款，之後綠界的付款通知真的到了照樣入帳。
 * 例如 12/07 同一筆預約先開了一次付款頁沒付、又開一次刷卡成功，第一筆以前一直顯示「還沒付款」。
 */
export function isAbandonedPayment(bookingStatus: string, p: PaymentCheckFields & { reconcile_count: number | null }): boolean {
  return p.status === 'pending' && p.returned_at === null && (p.reconcile_count ?? 0) >= RECONCILE_LIMIT && !WAITING.has(bookingStatus)
}
