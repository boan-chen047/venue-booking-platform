// POST /api/cron/query-payments：每 5 分鐘的排程呼叫，向綠界查還沒確認的付款（02 圖 13、C1、E1）。
//   付款確認中：從被導回起第 10、20、40 分鐘各查一次；最後一次還沒付 → 預約失效、不算次數、後台標紅「付款確認逾時」
//   預約已失效、付款還沒結果（有沒有被導回都算，通知沒到）：從付款建立起第 20、40 分鐘各查一次；
//     兩次都還沒付就停止主動查詢，之後綠界通知到了照樣入帳（11/29 擴大到預約先失效、才被導回的付款）
//   查到已付款 → 照付款成功處理（預約已失效的照「期限過了才付款」的規則）
// 每次只挑到了查詢時間的，每筆最多查 3 次，不會因為查太頻繁被綠界擋 30 分鐘。
//
// 11/28 從原本的 /api/cron/tick 拆出來：查退款、查付款各自一個排程，可以分批打開、分批驗證。
// 驗證：Authorization: Bearer <CRON_SECRET>（server/utils/cron.ts）。正式環境跳過測試帳號的付款。

export default defineEventHandler(async (event) => {
  requireCronSecret(event)
  return queryDuePayments(await cronScope(event))
})
