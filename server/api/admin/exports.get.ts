// GET /api/admin/exports?month=：後台「排程紀錄」的備份紀錄（04 API 表 E4，畫面是 11/26 新增的第 9 頁）。
// 列這個月每一天的每日備份，和這個月 1 日產生的上個月月報表（12/10 給需求方看的畫面：12 月裡看得到「11 月 月報表」，
// 因為它是 12/1 才產生的，失敗了也是在 12 月要處理）。新的在上面。
// 只列跟自己同一邊的：正式網站列正式的，開發模式（BDD）列測試的（12/10，migration 022）。
import type { AdminExports } from '#shared/types/admin'

export default defineEventHandler(async (event): Promise<AdminExports> => {
  await requireAdmin(event)
  const month = monthParam(getQuery(event).month)
  const { data, error } = await useDb().from('drive_exports')
    .select('id, period_type, period, file_name, drive_file_id, row_count, status, error, updated_at')
    .eq('is_test', import.meta.dev)
    .or(`and(period_type.eq.daily,period.like.${month}-*),and(period_type.eq.monthly,period.eq.${previousMonth(`${month}-01`)})`)
    .limit(100)
  if (error) dbError('admin.exports.list', error)
  const items = (data ?? []).map(e => ({
    id: e.id,
    kind: e.period_type as 'daily' | 'monthly',
    period: e.period,
    file_name: e.file_name,
    // 檔案在 Drive 上的網址；開發模式的假 Drive 沒有網址
    drive_url: e.drive_file_id && !e.drive_file_id.startsWith('fake-') ? `https://drive.google.com/file/d/${e.drive_file_id}/view` : null,
    row_count: e.row_count,
    status: e.status as 'success' | 'failed',
    error: e.error,
    updated_at: new Date(e.updated_at).toISOString(),
  }))
  // 照產生的日子排，新的在上面：每日備份是那天的隔天 00:00、月報表是這個月 1 日 00:00（跟 11/30 的每日備份同一刻，月報表排後面）
  const ranOn = (i: (typeof items)[number]) => (i.kind === 'daily' ? i.period : `${month}-00`)
  items.sort((a, b) => ranOn(b).localeCompare(ranOn(a)))
  return { month, items }
})
