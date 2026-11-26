// POST /api/bookings/{id}/cancel：取消預約（04 API 表 C2、循序圖 4 第一段）。一律整筆取消。
//   待付款：不用帶資料。直接取消、時段馬上釋放，不退款、不算未付款次數
//   已付款：要帶 bank_code、account_no。預約改為取消中、建立退款，接著馬上轉帳
// 退款金額由資料庫照實付金額算，前端送來的金額一律不看（C2 R3）。
// 回傳取消後的預約狀態，和退款的結果（成功、失敗、確認中；待付款的沒有退款是 null）。
import type { CancelResult } from '#shared/types/booking'

const STATUS_BY_CODE: Record<string, number> = { NOT_FOUND: 404, INVALID_STATE: 409, CANCEL_WINDOW_CLOSED: 422, INVALID_BANK_ACCOUNT: 422 }

export default defineEventHandler(async (event): Promise<CancelResult> => {
  const user = await requireMember(event)
  const bookingId = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(bookingId) || bookingId <= 0) throw createError({ statusCode: 404, statusMessage: 'NOT_FOUND', data: { code: 'NOT_FOUND' } })

  // 有帶帳戶就先檢查（待付款的用不到，但帶了錯的帳戶還是告訴他）；沒帶的話，已付款的會在資料庫被擋下
  const body = await readBody(event).catch(() => null) as { bank_code?: unknown, account_no?: unknown } | null
  const account = body?.bank_code !== undefined || body?.account_no !== undefined ? await checkAccount(body) : null

  const { data, error } = await useDb().rpc('cancel_booking', {
    p_user_id: user.id,
    p_booking_id: bookingId,
    p_bank_code: account?.bankCode ?? null,
    p_account_no: account?.account ?? null,
    p_account_masked: account?.masked ?? null,
  })
  if (error) {
    if (error.message === 'ACCOUNT_REQUIRED') {
      throw createError({ statusCode: 422, statusMessage: 'INVALID_BANK_ACCOUNT', data: { code: 'INVALID_BANK_ACCOUNT', message: '取消已付款的預約要填退款帳戶。' } })
    }
    if (error.message in STATUS_BY_CODE) throw createError({ statusCode: STATUS_BY_CODE[error.message], statusMessage: error.message, data: { code: error.message } })
    dbError('cancel_booking', error)
  }

  const r = data as { status: 'cancelled' | 'cancelling', refund_id: number | null, amount: number }
  if (r.status === 'cancelled' || !r.refund_id || !account) return { status: r.status, refund: null }

  const refund = await sendRefund(r.refund_id, account.bankCode, account.account, r.amount)
  return { status: refund === 'succeeded' ? 'cancelled' : 'cancelling', refund }
})
