// GET /api/admin/audit-logs?date=&admin_id=&action=：操作紀錄（04 API 表 E3）。只有查詢，沒有修改刪除。
// 會改資料的後台動作都還沒做，所以現在這張表是空的；先把查詢和畫面接好。
import type { AdminAuditLogs } from '#shared/types/admin'
import { maskName } from '#shared/utils/mask'

export default defineEventHandler(async (event): Promise<AdminAuditLogs> => {
  await requireAdmin(event)
  const query = getQuery(event)
  const date = dateParam(query.date)
  const adminId = Number(query.admin_id)
  const action = typeof query.action === 'string' ? query.action : ''
  const { from, to } = dayRange(date)
  const db = useDb()

  const [logs, admins] = await Promise.all([
    db.from('audit_logs').select('id, created_at, admin_id, action, target_type, target_id')
      .gte('created_at', from).lt('created_at', to).order('created_at', { ascending: false }).limit(1000),
    db.from('users').select('id, name').eq('role', 'admin').order('id'),
  ])
  if (logs.error) dbError('admin.audit.list', logs.error)
  if (admins.error) dbError('admin.audit.admins', admins.error)

  const adminName = new Map((admins.data ?? []).map(a => [a.id, a.name ? maskName(a.name) : `管理者 ${a.id}`]))
  const all = logs.data ?? []

  return {
    date,
    items: all
      .filter(l => !(Number.isInteger(adminId) && adminId > 0) || l.admin_id === adminId)
      .filter(l => !action || l.action === action)
      .map(l => ({
        id: l.id,
        created_at: new Date(l.created_at).toISOString(),
        admin: adminName.get(l.admin_id) ?? `管理者 ${l.admin_id}`,
        action: l.action,
        target: l.target_id ? `${l.target_type} #${l.target_id}` : l.target_type,
      })),
    admins: [...adminName].map(([id, name]) => ({ id, name })),
    // 類型的選項：這一天出現過的動作
    actions: [...new Set(all.map(l => l.action))].sort(),
  }
})
