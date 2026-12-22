// GET /api/admin/users?y=&m=&d=&state=&q=：會員列表（04 API 表 D4）。
// 12/22 改用後台共用的查詢列：加入日期（年月日，預設全部）、狀態、姓名或電話（模糊搜尋，原始的姓名電話比對）。
// 列表上的姓名、電話都遮罩；要看完整的再查單筆（GET /api/admin/users/{id}）。
import type { AdminUserState, AdminUsers } from '#shared/types/admin'
import { matchesKeyword } from '#shared/utils/keyword'
import { maskName, maskPhone } from '#shared/utils/mask'
import { inPeriod, parsePeriodFilter } from '#shared/utils/period'
import { todayTaipei } from '#shared/utils/slot'
import { currentUnpaidCount } from '#shared/utils/unpaid'

const STATES: AdminUserState[] = ['normal', 'suspended', 'banned', 'deleting', 'deleted']

export default defineEventHandler(async (event): Promise<AdminUsers> => {
  await requireAdmin(event)
  const query = getQuery(event)
  const q = String(query.q ?? '').trim()
  const period = parsePeriodFilter(query, todayTaipei(), { allowAll: true, defaultAll: true })
  const state = STATES.find(s => s === query.state)

  const { data, error } = await useDb().from('users')
    .select('id, name, phone, role, unpaid_count, unpaid_month, suspended_at, banned_until, deleted_at, deletion_requested_at, created_at')
    .order('created_at', { ascending: false }).limit(1000)
  if (error) dbError('admin.users.list', error)

  const now = Date.now()
  return {
    period,
    items: (data ?? [])
      // 用原始的姓名、電話比對，回給前端的才遮罩
      .filter(u => inPeriod(period, u.created_at) && matchesKeyword(q, u.name, u.phone))
      .map(u => ({
        id: u.id,
        name: u.name && !u.deleted_at ? maskName(u.name) : '',
        phone: u.phone && !u.deleted_at ? maskPhone(u.phone) : '',
        role: u.role === 'admin' ? 'admin' as const : 'customer' as const,
        unpaid_count: currentUnpaidCount(u, new Date(now)), // 這個月的次數（015：資料庫記的可能是上個月的）
        state: userState(u, now),
        deletion_date: deletionDate(u),
      }))
      .filter(u => !state || u.state === state),
  }
})
