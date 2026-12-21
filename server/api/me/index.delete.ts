// DELETE /api/me：申請刪除帳號（04 API 表 A2，A2 規則 1～3）。
//   還有沒處理完的預約或退款 → 409 HAS_ACTIVE_ITEMS，data.items 列出要先處理的項目
//   管理者 → 403 FORBIDDEN（管理者刪掉自己會把後台鎖死，要先改成顧客）
//   成功 → 進入 30 天反悔期：所有裝置登出（token_version 加 1），這台裝置的 Cookie 也清掉。
//          先存 LINE 編號的雜湊值，滿 30 天時如果還在停權、禁約中就留著（migration 024 purge_deleted_accounts）
import type { AccountOpenItem, DeletionRequested } from '#shared/types/me'
import { deletionDueDate } from '#shared/utils/accountDeletion'

export default defineEventHandler(async (event): Promise<DeletionRequested> => {
  const user = await requireMember(event)
  if (user.role === 'admin') throw createError({ statusCode: 403, statusMessage: 'FORBIDDEN', data: { code: 'FORBIDDEN' } })
  const db = useDb()

  const { data: row, error: findError } = await db.from('users').select('line_user_id').eq('id', user.id).single()
  if (findError) dbError('me.delete.find', findError)

  const { data, error } = await db.rpc('request_account_deletion', {
    p_user_id: user.id,
    // 已完成註冊的人一定有 LINE 編號；萬一沒有就不存雜湊值
    p_line_id_hash: (row.line_user_id ? lineIdHash(row.line_user_id) : null) as string,
  })
  if (error) {
    // 同時按兩次：第二次時已經在申請中
    if (error.message === 'NOT_FOUND') throw createError({ statusCode: 409, statusMessage: 'INVALID_STATE', data: { code: 'INVALID_STATE' } })
    if (error.message === 'FORBIDDEN') throw createError({ statusCode: 403, statusMessage: 'FORBIDDEN', data: { code: 'FORBIDDEN' } })
    dbError('me.delete', error)
  }
  const r = data as unknown as { ok: boolean, items?: AccountOpenItem[], deletion_requested_at?: string }
  if (!r.ok) {
    throw createError({ statusCode: 409, statusMessage: 'HAS_ACTIVE_ITEMS', data: { code: 'HAS_ACTIVE_ITEMS', items: r.items ?? [] } })
  }

  clearLogin(event)
  return { deletion_date: deletionDueDate(r.deletion_requested_at ?? new Date().toISOString()) }
})
