// POST /api/cron/tick：每分鐘的排程呼叫這支（11/27 你同意的排程方案，取代 04 原本的 query-payments、confirm-refunds 兩支）。
//   1. 退款：處理中卡超過 2 分鐘的先改成確認中，確認中的向銀行查（02 圖 9B、C4）
//   2. 付款：到了查詢時間的訂單向綠界查，付款確認中查滿 3 次還沒付就失效（02 圖 13、C1、E1）
// 為什麼合成一支：兩件都是「每分鐘、要問外面」的工作，一支 API、一把密鑰就好。
// 付款每分鐘挑一次「到了查詢時間的」，每筆訂單問綠界的次數跟每 5 分鐘一樣（最多 3 次），查詢時間更準。
// 只動資料庫的工作（逾時釋放、每月 1 日次數歸零）由資料庫的排程直接執行，不經過這支。
//
// 驗證：Authorization: Bearer <CRON_SECRET>（server/utils/cron.ts）。
// 回傳這次處理了幾筆；pg_net 不等回應，所以每一筆的結果都已經寫進資料庫，出錯的記在 Vercel 的紀錄。
import type { CronScope } from '~~/server/utils/scheduled'

export default defineEventHandler(async (event) => {
  requireCronSecret(event)

  // 開發模式的 BDD 可以指定只處理哪幾筆預約，不動到不是測試建立的資料；正式環境不理會
  const scope: CronScope = {}
  if (import.meta.dev) {
    const body = ((await readBody(event).catch(() => null)) ?? {}) as { booking_ids?: unknown }
    if (Array.isArray(body.booking_ids)) scope.bookingIds = body.booking_ids.map(Number).filter(Number.isInteger)
  }

  // 退款先做：錢還在場館、時段還鎖著的事比較急。一邊出錯不影響另一邊
  const refunds = await confirmOpenRefunds(scope).catch((e) => {
    console.error('[cron] refunds', e)
    return null
  })
  const payments = await queryDuePayments(scope).catch((e) => {
    console.error('[cron] payments', e)
    return null
  })
  return { refunds, payments }
})
