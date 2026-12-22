// POST /api/cron/send-reminders：每天 21:00（台灣時間）的排程呼叫，推播隔天的場次（E2，04 第三章排程表）。
// 每位顧客只送一次，失敗的由 /api/cron/retry-reminders 重試；重複呼叫也不會推第二則。
// 驗證：Authorization: Bearer <CRON_SECRET>（server/utils/cron.ts）。正式環境只推真的顧客，開發模式只推測試帳號。

export default defineEventHandler(async (event) => {
  requireCronSecret(event)
  return sendDailyReminders()
})
