// POST /api/bookings/{id}/payments：前往付款（04 API 表 C1、循序圖 2 的第 1～5 步）。
// 建立一筆新的付款，回傳要送去綠界的表單欄位；前端收到後自動送出表單，瀏覽器就會跳到綠界的付款頁。
// 每按一次都是新的訂單編號（綠界規定編號不能重複使用）。
import type { PaymentForm } from '#shared/types/booking'
import { formatHour } from '#shared/utils/slot'

const STATUS_BY_CODE: Record<string, number> = { NOT_FOUND: 404, INVALID_STATE: 409, PAYMENT_WINDOW_CLOSED: 422 }

export default defineEventHandler(async (event): Promise<PaymentForm> => {
  const user = await requireMember(event)
  const bookingId = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(bookingId) || bookingId <= 0) throw createError({ statusCode: 404, statusMessage: 'NOT_FOUND', data: { code: 'NOT_FOUND' } })

  const config = ecpayConfig()
  const tradeNo = newTradeNo(bookingId)
  const { data, error } = await useDb().rpc('start_payment', { p_user_id: user.id, p_booking_id: bookingId, p_trade_no: tradeNo })
  if (error) {
    if (error.message in STATUS_BY_CODE) throw createError({ statusCode: STATUS_BY_CODE[error.message], statusMessage: error.message, data: { code: error.message } })
    dbError('start_payment', error)
  }
  const b = data as { amount: number, venue_name: string, date: string, start_hour: number, hours: number }

  const origin = siteOrigin(event)
  return buildCheckout(config, {
    tradeNo,
    amount: b.amount, // 金額是資料庫裡這筆預約的金額，不是前端傳來的
    // 顧客在綠界付款頁看到的品名，例如「羽球 A 場 11/20 15:00-17:00」
    itemName: `${b.venue_name} ${b.date.slice(5).replace('-', '/')} ${formatHour(b.start_hour)}-${formatHour(b.start_hour + b.hours)}`,
    returnUrl: `${origin}/api/webhooks/ecpay`,
    orderResultUrl: `${origin}/api/webhooks/ecpay/return`,
    clientBackUrl: `${origin}/my/bookings/${bookingId}`,
  })
})
