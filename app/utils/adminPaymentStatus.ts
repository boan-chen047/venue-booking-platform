// 後台付款狀態的中文和顏色：付款記錄、會員資料的付款明細共用。狀態的判斷在 shared/utils/adminPayment.ts。
import type { AdminPaymentStatus } from '#shared/types/admin'

export const ADMIN_PAYMENT_STATUS: Record<AdminPaymentStatus, [label: string, look: string]> = {
  paid: ['已付款', 'bg-free-bg text-free-fg'],
  refunded: ['已全額退款', 'bg-off-bg text-off-fg'],
  pending: ['還沒付款', 'bg-hold-bg text-hold-fg'],
  // 開了付款頁沒付、預約已經不等這筆了（12/22 使用者決定）：灰色，不用處理
  abandoned: ['放棄付款', 'bg-off-bg text-off-fg'],
  failed: ['付款失敗', 'bg-error-container text-error-foreground'],
  // 12/07 ACID 檢查：金額不符直接寫原因（D2 情境），重複付款是等顧客填帳戶退款；對帳查不出結果的要人工對帳。
  // 「金額不符待退」是核實後的狀態，12/08 起後台不做核實，暫時不會出現（資料庫函式留著，之後要做可以直接接回）
  anomaly: ['金額不符', 'bg-destructive text-white'],
  mismatch_refund: ['金額不符待退', 'bg-hold-bg text-hold-fg'],
  duplicate: ['重複付款待退', 'bg-hold-bg text-hold-fg'],
  unresolved: ['需人工對帳', 'bg-destructive text-white'],
  confirm_timeout: ['付款確認逾時', 'bg-destructive text-white'],
  // 預約先失效、才被導回的付款（11/29）：跟「還沒付款」同色、不算異常。標籤配合固定寬度，最多 6 個字
  late_checking: ['確認中', 'bg-hold-bg text-hold-fg'],
  late_unconfirmed: ['未查到付款', 'bg-hold-bg text-hold-fg'],
}
