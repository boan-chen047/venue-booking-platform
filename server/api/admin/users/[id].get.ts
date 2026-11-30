// GET /api/admin/users/{id}：一位會員的完整資料（04 API 表 D4）。這裡才看得到完整電話。
import type { AdminUserDetail } from '#shared/types/admin'
import { currentUnpaidCount } from '#shared/utils/unpaid'

export default defineEventHandler(async (event): Promise<AdminUserDetail> => {
  await requireAdmin(event)
  const id = Number(getRouterParam(event, 'id'))
  const notFound = () => createError({ statusCode: 404, statusMessage: 'NOT_FOUND', data: { code: 'NOT_FOUND' } })
  if (!Number.isInteger(id) || id <= 0) throw notFound()
  const db = useDb()

  const [user, bookings] = await Promise.all([
    db.from('users')
      .select('id, name, phone, role, unpaid_count, unpaid_month, suspended_at, suspend_reason, banned_until, deleted_at, deletion_requested_at, created_at, is_line_friend')
      .eq('id', id).maybeSingle(),
    // head: true 只要筆數，不把資料讀回來
    db.from('bookings').select('id', { count: 'exact', head: true }).eq('user_id', id),
  ])
  if (user.error) dbError('admin.users.get', user.error)
  if (bookings.error) dbError('admin.users.bookings', bookings.error)
  const u = user.data
  if (!u) throw notFound()

  const now = Date.now()
  return {
    id: u.id,
    name: u.name ?? '',
    phone: u.phone ?? '',
    role: u.role === 'admin' ? 'admin' : 'customer',
    state: userState(u, now),
    joined_at: new Date(u.created_at).toISOString(),
    booking_count: bookings.count ?? 0,
    unpaid_count: currentUnpaidCount(u, new Date(now)), // 這個月的次數（015：資料庫記的可能是上個月的）
    banned_until: u.banned_until && Date.parse(u.banned_until) > now ? new Date(u.banned_until).toISOString() : null,
    suspended_at: u.suspended_at ? new Date(u.suspended_at).toISOString() : null,
    suspend_reason: u.suspend_reason,
    is_line_friend: u.is_line_friend,
  }
})
