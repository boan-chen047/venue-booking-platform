// POST /api/cron/backup：每天 00:00（台灣時間）的排程呼叫（E4 資料備份，04 第三章排程表）。
//   備份前一天新增或有變動的預約、付款、退款到 Google Drive；每月 1 日另外產生上個月的月報表、刪掉超過 5 年的備份檔。
// 驗證：Authorization: Bearer <CRON_SECRET>（server/utils/cron.ts）。
// 開發模式（BDD）可以在 body 帶 which（'daily' 只做每日備份、'monthly' 只做每月 1 日的工作，不用等到 1 號）
// 和 date（每日備份要備份哪一天），正式環境不看 body。
// 回傳每一項的結果；失敗的原因也寫進備份紀錄，後台「排程紀錄」看得到。
import type { BackupTestOptions } from '~~/server/utils/backup'

export default defineEventHandler(async (event) => {
  requireCronSecret(event)
  const options: BackupTestOptions = {}
  if (import.meta.dev) {
    const body = ((await readBody(event).catch(() => null)) ?? {}) as { which?: unknown, date?: unknown }
    if (body.which === 'daily' || body.which === 'monthly') options.which = body.which
    if (typeof body.date === 'string' && isCalendarDate(body.date)) options.date = body.date
  }
  return runScheduledBackup(options)
})
