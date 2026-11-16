// GET /api/admin/users?q=：會員列表（04 API 表 D4）。q 用姓名或電話找。
// 列表上的姓名、電話都遮罩；要看完整的再查單筆（GET /api/admin/users/{id}）。
import type { AdminUsers } from '#shared/types/admin'
import { maskName, maskPhone } from '#shared/utils/mask'

export default defineEventHandler(async (event): Promise<AdminUsers> => {
  await requireAdmin(event)
  const q = String(getQuery(event).q ?? '').trim()

  const { data, error } = await useDb().from('users')
    .select('id, name, phone, role, unpaid_count, suspended_at, banned_until, deleted_at, deletion_requested_at, created_at')
    .order('created_at', { ascending: false }).limit(1000)
  if (error) dbError('admin.users.list', error)

  const now = Date.now()
  return {
    items: (data ?? [])
      // 用原始的姓名、電話比對，回給前端的才遮罩
      .filter(u => !q || u.name?.includes(q) || u.phone?.includes(q))
      .map(u => ({
        id: u.id,
        name: u.name && !u.deleted_at ? maskName(u.name) : '',
        phone: u.phone && !u.deleted_at ? maskPhone(u.phone) : '',
        role: u.role === 'admin' ? 'admin' : 'customer',
        unpaid_count: u.unpaid_count,
        state: userState(u, now),
        deletion_date: deletionDate(u),
      })),
  }
})
