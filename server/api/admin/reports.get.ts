// GET /api/admin/reports?y=&m=&d=：營收與使用率、圖表（04 API 表 D2）。
// 12/22 起期間用後台共用的年月日（shared/utils/period.ts）：三個都填看一天、填到月看一個月、只填年看一整年；沒帶是這個月。
// 舊的 ?period=day&date=YYYY-MM-DD、?month=YYYY-MM 照樣可以用（以前的連結、測試）。
// 算法在 server/utils/report.ts，跟每月 1 日存到 Google Drive 的月報表（E4）共用，數字才會一樣。
import type { AdminReport, ReportPeriodKind } from '#shared/types/admin'
import { parsePeriodFilter } from '#shared/utils/period'
import { todayTaipei } from '#shared/utils/slot'

export default defineEventHandler(async (event): Promise<AdminReport> => {
  await requireAdmin(event)
  const query = getQuery(event)
  if (query.period === 'day') {
    const date = dateParam(query.date)
    return buildReport('day', date)
  }
  if (typeof query.month === 'string' && query.y === undefined) return buildReport('month', monthParam(query.month))

  const p = parsePeriodFilter(query, todayTaipei())!
  const period: ReportPeriodKind = p.day ? 'day' : p.month ? 'month' : 'year'
  const value = p.day ? `${p.year}-${p.month}-${p.day}` : p.month ? `${p.year}-${p.month}` : p.year
  return buildReport(period, value)
})
