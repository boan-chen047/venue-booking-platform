// POST /api/cron/confirm-refunds：每分鐘的排程呼叫，查還沒有結果的退款（02 圖 9B、C4）。
//   處理中卡超過 2 分鐘的先改成確認中；確認中、還沒滿 30 分鐘的向銀行查：
//   已轉出 → 退款成功；沒轉出去 → 用同一個帳戶自動重轉（最多 3 次）；沒回覆 → 下一分鐘再查
//
// 11/28 從原本的 /api/cron/tick 拆出來：查退款、查付款各自一個排程，可以分批打開、分批驗證。
// 驗證：Authorization: Bearer <CRON_SECRET>（server/utils/cron.ts）。正式環境跳過測試帳號的退款。
// 回傳這次查了幾筆；pg_net 不等回應，所以每一筆的結果都已經寫進資料庫，出錯的記在 Vercel 的紀錄。

export default defineEventHandler(async (event) => {
  requireCronSecret(event)
  return confirmOpenRefunds(await cronScope(event))
})
