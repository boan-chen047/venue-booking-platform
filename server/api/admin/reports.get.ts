// GET /api/admin/reports?period=day&date= 或 ?period=month&month=：營收與使用率（04 API 表 D2）。
// 算法在 server/utils/report.ts，跟每月 1 日存到 Google Drive 的月報表（E4）共用，數字才會一樣。
import type { AdminReport } from '#shared/types/admin'

export default defineEventHandler(async (event): Promise<AdminReport> => {
  await requireAdmin(event)
  const query = getQuery(event)
  const period = query.period === 'day' ? 'day' : 'month'
  return buildReport(period, period === 'day' ? dateParam(query.date) : monthParam(query.month))
})
