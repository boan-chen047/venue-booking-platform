// POST /api/cron/backup：每天 00:00（台灣時間）的排程呼叫（E4 資料備份，04 第三章排程表）。
//   備份前一天新增或有變動的預約、付款、退款到 Google Drive；每月 1 日另外產生上個月的月報表、刪掉超過 5 年的備份檔。
// 驗證：Authorization: Bearer <CRON_SECRET>（server/utils/cron.ts）。
// body 帶 catch_up: true 是補做（00:10～06:30 的排程，第 29 支 migration）：前一天已經備份成功就跳過，漏跑或失敗的再做一次。
// 開發模式（BDD）可以在 body 帶 which（'daily' 只做每日備份、'monthly' 只做每月 1 日的工作，不用等到 1 號）
// 和 date（每日備份要備份哪一天），正式環境不看這兩個。
// 回傳每一項的結果；失敗的原因也寫進備份紀錄，後台「排程紀錄」看得到。
import type { ScheduledBackupOptions } from '~~/server/utils/backup'

export default defineEventHandler(async (event) => {
  requireCronSecret(event)
  const body = ((await readBody(event).catch(() => null)) ?? {}) as { catch_up?: unknown, which?: unknown, date?: unknown }
  const options: ScheduledBackupOptions = { catchUp: body.catch_up === true }
  if (import.meta.dev) {
    if (body.which === 'daily' || body.which === 'monthly') options.which = body.which
    if (typeof body.date === 'string' && isCalendarDate(body.date)) options.date = body.date
  }
  return runScheduledBackup(options)
})
