// GET /api/admin/users/{id}：一位會員的完整資料（04 API 表 D4）。這裡才看得到完整電話。
import type { AdminUserDetail } from '#shared/types/admin'
import { currentUnpaidCount } from '#shared/utils/unpaid'
import { todayTaipei } from '#shared/utils/slot'

export default defineEventHandler(async (event): Promise<AdminUserDetail> => {
  await requireAdmin(event)
  const id = Number(getRouterParam(event, 'id'))
  const notFound = () => createError({ statusCode: 404, statusMessage: 'NOT_FOUND', data: { code: 'NOT_FOUND' } })
  if (!Number.isInteger(id) || id <= 0) throw notFound()
  const db = useDb()

  const [user, bookings] = await Promise.all([
    db.from('users')
      .select('id, name, phone, role, unpaid_count, unpaid_month, suspended_at, suspend_reason, banned_until, ban_reason, deleted_at, deletion_requested_at, created_at, is_line_friend')
      .eq('id', id).maybeSingle(),
    // head: true 只要筆數，不把資料讀回來
    db.from('bookings').select('id', { count: 'exact', head: true }).eq('user_id', id),
  ])
  if (user.error) dbError('admin.users.get', user.error)
  if (bookings.error) dbError('admin.users.bookings', bookings.error)
  const u = user.data
  if (!u) throw notFound()

  const now = Date.now()
  const state = userState(u, now)
  const deletion = deletionDate(u)
  const banned = !!u.banned_until && Date.parse(u.banned_until) > now
  const [suspendedBy, onHold] = await Promise.all([
    u.suspended_at ? suspendedByName(id) : null,
    // 過了預定刪除日還在申請中：排程因為還有沒處理完的退款，先不清個資（A2 規則 4）
    state === 'deleting' && deletion! <= todayTaipei(new Date(now)) ? hasOpenItems(id) : false,
  ])
  return {
    id: u.id,
    name: u.name ?? '',
    phone: u.phone ?? '',
    role: u.role === 'admin' ? 'admin' : 'customer',
    state,
    joined_at: new Date(u.created_at).toISOString(),
    booking_count: bookings.count ?? 0,
    unpaid_count: currentUnpaidCount(u, new Date(now)), // 這個月的次數（015：資料庫記的可能是上個月的）
    banned_until: banned ? new Date(u.banned_until!).toISOString() : null,
    // 11/26 以前的禁約原因是空的，都是未付款
    ban_reason: banned ? (u.ban_reason === 'cancel_limit' ? 'cancel_limit' : 'unpaid') : null,
    suspended_at: u.suspended_at ? new Date(u.suspended_at).toISOString() : null,
    suspend_reason: u.suspend_reason,
    suspended_by: suspendedBy,
    deletion_date: deletion,
    deletion_on_hold: onHold,
    is_line_friend: u.is_line_friend,
  }
})

/** 最近一次停權這位會員的管理者姓名（操作紀錄 user.suspend）。直接改資料庫停權的（測試、舊資料）找不到就是 null */
async function suspendedByName(userId: number): Promise<string | null> {
  const db = useDb()
  const { data, error } = await db.from('audit_logs').select('admin:users!audit_logs_admin_id_fkey(name)')
    .eq('action', 'user.suspend').eq('target_type', 'user').eq('target_id', userId)
    .order('id', { ascending: false }).limit(1).maybeSingle()
  if (error) dbError('admin.users.suspended_by', error)
  return data?.admin?.name ?? null
}

async function hasOpenItems(userId: number): Promise<boolean> {
  const { data, error } = await useDb().rpc('account_open_items', { p_user_id: userId })
  if (error) dbError('admin.users.open_items', error)
  return Array.isArray(data) && data.length > 0
}
