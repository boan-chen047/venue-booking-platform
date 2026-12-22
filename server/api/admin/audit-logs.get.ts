// GET /api/admin/audit-logs?y=&m=&d=&admin_id=&action=&q=：操作紀錄（04 API 表 E3）。只有查詢，沒有修改刪除。
// 12/22 改用後台共用的查詢列：年月日（沒帶是這個月，原本是起訖日期）、操作人、類型、關鍵字。
// 期間、操作人、類型直接交給資料庫；關鍵字（模糊搜尋）比對對象、操作人、類型和修改內容的文字，在程式裡比。
// 測試帳號做的預設不列（12/23 使用者決定）：BDD 每晚留下幾百筆，會把真的操作擠掉。選了操作人就照選的列，包含測試帳號，
// 有人在本機用測試帳號改到真的場地時還查得到。開發模式（本機、BDD）相反，預設只列測試帳號的，跟備份、報表同一個做法。
import type { AdminAuditLogs } from '#shared/types/admin'
import { AUDIT_ACTIONS, auditActionText, auditChanges } from '#shared/utils/auditText'
import { matchesKeyword } from '#shared/utils/keyword'
import { parsePeriodFilter, periodRange } from '#shared/utils/period'
import { formatHour, formatSlotDate, todayTaipei } from '#shared/utils/slot'

/** 一次最多回幾筆；範圍太大時畫面會提示縮小範圍 */
const LIMIT = 500

export default defineEventHandler(async (event): Promise<AdminAuditLogs> => {
  await requireAdmin(event)
  const query = getQuery(event)
  const period = parsePeriodFilter(query, todayTaipei())!
  const { from, to } = periodRange(period)
  const keyword = String(query.q ?? '').trim()
  const adminId = Number(query.admin_id)
  const byAdmin = Number.isSafeInteger(adminId) && adminId > 0
  const action = typeof query.action === 'string' && Object.hasOwn(AUDIT_ACTIONS, query.action) ? query.action : ''
  const db = useDb()

  let q = db.from('audit_logs').select('id, created_at, admin_id, action, target_type, target_id, before, after, operator:users!inner(is_test)')
    .gte('created_at', from).lt('created_at', to)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(LIMIT)
  q = byAdmin ? q.eq('admin_id', adminId) : q.eq('operator.is_test', Boolean(import.meta.dev))
  if (action) q = q.eq('action', action)
  const { data: logs, error } = await q
  if (error) dbError('admin.audit.list', error)

  // 操作人的姓名：現在是管理者的，加上這段期間出現過的（可能已經不是管理者）。管理者不遮罩，才分得出是哪一位（02 只遮罩顧客）
  // 篩選中的操作人：只有他真的有操作紀錄（不限這段期間）才一起查，選單才不會少了已卸任的他；
  // 隨便帶一個顧客的編號不能拿到完整姓名（後台列表顧客姓名要遮罩）
  let extra: number[] = []
  if (byAdmin) {
    const { data: hit, error: hitError } = await db.from('audit_logs').select('admin_id').eq('admin_id', adminId).limit(1)
    if (hitError) dbError('admin.audit.admin_hit', hitError)
    extra = (hit ?? []).map(h => h.admin_id)
  }
  const adminIds = [...new Set([...(logs ?? []).map(l => l.admin_id), ...extra])]
  const { data: people, error: peopleError } = await db.from('users').select('id, name, role')
    .or(`role.eq.admin${adminIds.length ? `,id.in.(${adminIds.join(',')})` : ''}`).order('id')
  if (peopleError) dbError('admin.audit.admins', peopleError)
  const nameOf = new Map((people ?? []).map(p => [p.id, p.name || `管理者 ${p.id}`]))

  // 對象的名稱：場地查目前的名稱；暫停開放用紀錄裡存的場地名稱、日期、時段
  const venueIds = [...new Set((logs ?? []).filter(l => l.target_type === 'venue' && l.target_id).map(l => l.target_id!))]
  const venueName = new Map<number, string>()
  if (venueIds.length) {
    const { data: venues, error: venueError } = await db.from('venues').select('id, name').in('id', venueIds)
    if (venueError) dbError('admin.audit.venues', venueError)
    for (const v of venues ?? []) venueName.set(v.id, v.name)
  }

  // 會員（停權、解除停權、提前解除禁約）：顯示遮罩後的姓名，跟後台列表一樣；已刪除的帳號顯示「已刪除帳號」
  const userIds = [...new Set((logs ?? []).filter(l => l.target_type === 'user' && l.target_id).map(l => l.target_id!))]
  const userName = new Map<number, string>()
  if (userIds.length) {
    const { data: members, error: memberError } = await db.from('users').select('id, name, deleted_at').in('id', userIds)
    if (memberError) dbError('admin.audit.users', memberError)
    for (const m of members ?? []) userName.set(m.id, customerLabel(m))
  }

  const asObject = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null)
  function target(l: { target_type: string, target_id: number | null, before: unknown, after: unknown }): string {
    // 場地被刪掉（例如測試場地清掉）時，用紀錄裡存的名稱
    if (l.target_type === 'venue' && l.target_id) return venueName.get(l.target_id) ?? String(asObject(l.after)?.name ?? asObject(l.before)?.name ?? `場地 #${l.target_id}`)
    if (l.target_type === 'closure') {
      const c = asObject(l.after) ?? asObject(l.before)
      if (c?.date) return `${c.venue_name ?? ''} ${formatSlotDate(String(c.date))} ${formatHour(Number(c.start_hour))}–${formatHour(Number(c.end_hour))}`.trim()
    }
    // 重新備份（E4）：顯示備份哪一天（月報表是哪個月）
    if (l.target_type === 'export') {
      const period = asObject(l.before)?.period
      return period ? `備份 ${period}` : '備份'
    }
    if (l.target_type === 'user' && l.target_id) return userName.get(l.target_id) ?? '已刪除帳號'
    // 公告（D5）：用紀錄裡存的內容（刪掉的公告也看得出是哪一則）
    if (l.target_type === 'announcement') {
      const title = asObject(l.after)?.title ?? asObject(l.before)?.title
      if (title) return `公告「${String(title)}」`
    }
    if (l.target_type === 'payment') return `付款 #${l.target_id}`
    if (l.target_type === 'refund') return `退款 #${l.target_id}`
    return l.target_id ? `${l.target_type} #${l.target_id}` : l.target_type
  }

  const items = (logs ?? []).map(l => ({
    id: l.id,
    created_at: new Date(l.created_at).toISOString(),
    admin: nameOf.get(l.admin_id) ?? `管理者 ${l.admin_id}`,
    action: l.action,
    target: target(l),
    before: asObject(l.before),
    after: asObject(l.after),
  }))
  return {
    period,
    // 看查到幾筆，不是篩完剩幾筆：關鍵字只在這 500 筆裡找，更舊的可能沒找到，畫面要提示
    truncated: (logs ?? []).length >= LIMIT,
    items: items.filter(i => matchesKeyword(keyword, i.target, i.admin, auditActionText(i.action), ...auditChanges(i.before, i.after))),
    admins: (people ?? []).map(p => ({ id: p.id, name: nameOf.get(p.id)! })),
    actions: Object.keys(AUDIT_ACTIONS),
  }
})
