// 一筆付款在後台的狀態。付款記錄（GET /api/admin/payments）和會員資料的付款明細（GET /api/admin/users/{id}）共用，兩邊才會一樣。
// 中文和顏色在 app/utils/adminPaymentStatus.ts。
import type { AdminPaymentStatus } from '../types/admin'
import { isAbandonedPayment, lateReturnAdminStatus, type PaymentCheckFields } from './latePayment'

export interface AdminPaymentFields extends PaymentCheckFields {
  anomaly: string | null
  extra_reason: string | null
  reconcile_count: number | null
}

/** bookingStatus 傳資料庫裡的原始狀態 */
export function adminPaymentStatus(p: AdminPaymentFields, bookingStatus: string): AdminPaymentStatus {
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
