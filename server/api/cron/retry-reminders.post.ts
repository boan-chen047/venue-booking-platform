// POST /api/cron/retry-reminders：每分鐘的排程呼叫，重送沒送成功的提醒（E2-Q2，04 第三章排程表）。
// 21:00 推的和付款成功時立刻推的都由這支重試：隔 1 分鐘一次，最多重試 3 次（共推 4 次）。
// 驗證：Authorization: Bearer <CRON_SECRET>（server/utils/cron.ts）。
// 開發模式不等 1 分鐘：BDD 自己決定什麼時候重試。

export default defineEventHandler(async (event) => {
  requireCronSecret(event)
  return retryReminders({ noWait: Boolean(import.meta.dev) })
})
