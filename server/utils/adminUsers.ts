// 會員在後台顯示的狀態（列表和單筆共用同一套判斷）。
import type { AdminUserState } from '#shared/types/admin'
import { deletionDueDate } from '#shared/utils/accountDeletion'

interface UserRow {
  deleted_at: string | null
  deletion_requested_at: string | null
  suspended_at: string | null
  banned_until: string | null
}

/** 優先順序：已刪除 → 刪除申請中 → 停權 → 禁約 → 正常 */
export function userState(u: UserRow, now: number = Date.now()): AdminUserState {
  if (u.deleted_at) return 'deleted'
  if (u.deletion_requested_at) return 'deleting'
  if (u.suspended_at) return 'suspended'
  if (u.banned_until && Date.parse(u.banned_until) > now) return 'banned'
  return 'normal'
}

/** 已刪除：刪除的時間；刪除申請中：預定刪除的台灣日期（申請那天加 30 天，'YYYY-MM-DD'）；其他是 null */
export function deletionDate(u: UserRow): string | null {
  if (u.deleted_at) return new Date(u.deleted_at).toISOString()
  if (u.deletion_requested_at) return deletionDueDate(u.deletion_requested_at)
  return null
}
