// POST /api/webhooks/ecpay/return：顧客付完款，瀏覽器被綠界導回這裡（OrderResultURL）。04 API 表、循序圖 2。
// 這裡只做兩件事：把預約改成「付款確認中」（時段繼續鎖住），然後把顧客帶到付款結果頁。
// 不會直接改成已付款：瀏覽器帶回的資料可能被改過，顧客也可能關掉視窗根本沒回來。
// 已付款只認伺服器通知（/api/webhooks/ecpay）或主動向綠界查詢的結果。
import type { EcpayParams } from '~~/server/utils/ecpay'

export default defineEventHandler(async (event) => {
  const body = ((await readBody<EcpayParams>(event)) ?? {}) as EcpayParams
  const config = ecpayConfig()
  const db = useDb()
  const result = parseNotification(body)
  const valid = verifyCheckMac(body, config.hashKey, config.hashIv)

  let bookingId: number | null = null

  if (valid && result.paid && !result.simulated) {
    const { data, error } = await db.rpc('mark_payment_returned', { p_trade_no: result.tradeNo })
    if (error) dbError('mark_payment_returned', error)
    bookingId = data

    // 開發模式：綠界的伺服器打不到 localhost，通知永遠不會到，所以這裡直接向綠界查一次結果。
    // 查詢是我們主動連到綠界問的，內容可信，查到已付款就可以入帳。
    // 正式環境不這樣做：綠界建議付款後過一段時間再查，那邊由通知和排程處理（循序圖 3）。
    // BDD 用測試替身指定了這筆訂單的查詢結果時，這裡不查：由測試自己決定什麼時候跑排程去查
    // （C1-2「預約先失效、才被導回」要確認導回當下沒有入帳，排程才是第一次查詢，11/29 AI 討論）
    if (import.meta.dev && bookingId !== null && !testDoubles()?.ecpayQuery.has(result.tradeNo)) {
      const queried = await queryTrade(config, result.tradeNo)
      if (queried?.status === 'paid') await settlePayment(queried.result)
    }
  }
  else if (result.tradeNo) {
    // 付款失敗、或檢查碼不對：不改任何資料，只是查出是哪一筆預約，好把顧客帶回那一頁
    const { data } = await db.from('payments').select('booking_id').eq('merchant_trade_no', result.tradeNo).maybeSingle()
    bookingId = data?.booking_id ?? null
  }

  // 303：告訴瀏覽器「改用 GET 去這個網址」（綠界是用 POST 導回來的）
  return sendRedirect(event, bookingId === null ? '/' : `/my/bookings/${bookingId}/result`, 303)
})
