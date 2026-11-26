// POST /api/bookings/{id}/refunds：填退款帳戶（04 API 表 C3、C4）。兩種情況會用到：
//   待退款：錢收了但預約沒成立（期限過了才付款、取消後才付款），顧客填好帳戶 → 取消中、開始退款
//   取消中、上一筆退款失敗（帳號有誤，或重轉 3 次都沒轉出去）：修改帳戶重新申請，失敗那筆留著記錄
// 請求：bank_code、account_no。回傳格式跟取消預約一樣。
import type { CancelResult } from '#shared/types/booking'

const STATUS_BY_CODE: Record<string, number> = { NOT_FOUND: 404, INVALID_STATE: 409, INVALID_BANK_ACCOUNT: 422 }

export default defineEventHandler(async (event): Promise<CancelResult> => {
  const user = await requireMember(event)
  const bookingId = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(bookingId) || bookingId <= 0) throw createError({ statusCode: 404, statusMessage: 'NOT_FOUND', data: { code: 'NOT_FOUND' } })

  const account = await checkAccount(await readBody(event).catch(() => null))
  const { data, error } = await useDb().rpc('create_refund', {
    p_user_id: user.id,
    p_booking_id: bookingId,
    p_bank_code: account.bankCode,
    p_account_no: account.account,
    p_account_masked: account.masked,
  })
  if (error) {
    if (error.message in STATUS_BY_CODE) throw createError({ statusCode: STATUS_BY_CODE[error.message], statusMessage: error.message, data: { code: error.message } })
    dbError('create_refund', error)
  }

  const r = data as { refund_id: number, amount: number }
  const refund = await sendRefund(r.refund_id, account.bankCode, account.account, r.amount)
  return { status: refund === 'succeeded' ? 'cancelled' : 'cancelling', refund }
})
