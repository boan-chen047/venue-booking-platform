// 刪除帳號（A2）共用的小工具：要先處理的項目怎麼顯示、預定哪天刪除。前端、後端、單元測試共用。
import type { AccountOpenItem, OpenItemState } from '#shared/types/me'
import { formatHour } from './slot'

/** 申請刪除後的反悔期（A2）：照台灣日期算，11/06 申請、12/06 那天的排程刪除（migration 024 purge_deleted_accounts） */
export const DELETION_GRACE_DAYS = 30

/** 要先處理的項目的狀態 → 畫面上的字（A2 情境的「顯示」欄） */
export const OPEN_ITEM_LABEL: Record<OpenItemState, string> = {
  pending: '待付款',
  payment_confirming: '付款確認中',
  paid: '已付款',
  refund_pending: '待退款',
  refund_processing: '退款處理中',
  refund_confirming: '退款確認中',
  refund_failed: '退款失敗',
}

/** 「A 羽球場 11/10 18:00（待付款）」 */
export function openItemText(item: Pick<AccountOpenItem, 'venue_name' | 'date' | 'start_hour' | 'state'>): string {
  const [, m, d] = item.date.split('-')
  return `${item.venue_name} ${m}/${d} ${formatHour(item.start_hour)}（${OPEN_ITEM_LABEL[item.state] ?? item.state}）`
}

/** 申請刪除的時間 → 預定刪除的台灣日期 'YYYY-MM-DD'（申請那天的台灣日期加 30 天） */
export function deletionDueDate(requestedAt: string): string {
  const taipei = new Date(Date.parse(requestedAt) + 8 * 3600e3)
  taipei.setUTCDate(taipei.getUTCDate() + DELETION_GRACE_DAYS)
  return taipei.toISOString().slice(0, 10)
}
