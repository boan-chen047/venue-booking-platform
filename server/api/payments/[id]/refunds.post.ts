// POST /api/payments/{id}/refunds：收了要退的款項（重複付款、金額不符經管理者核實）填退款帳戶、或退款失敗後修改帳戶重新申請
// （12/07 ACID 檢查 F3）。退的是綠界實際收到的金額，退款成功只改這筆付款，原本的預約不受影響。
// 請求：bank_code、account_no。回傳這次轉帳的結果（succeeded 成功、failed 帳號有誤、confirming 還在確認）。
import type { RefundOutcome } from '~~/server/utils/refunds'

const STATUS_BY_CODE: Record<string, number> = { NOT_FOUND: 404, INVALID_STATE: 409, INVALID_BANK_ACCOUNT: 422 }

export default defineEventHandler(async (event): Promise<{ refund: RefundOutcome }> => {
  const user = await requireMember(event)
  const paymentId = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(paymentId) || paymentId <= 0) throw createError({ statusCode: 404, statusMessage: 'NOT_FOUND', data: { code: 'NOT_FOUND' } })

  const account = await checkAccount(await readBody(event).catch(() => null))
  const { data, error } = await useDb().rpc('create_extra_refund', {
    p_user_id: user.id,
    p_payment_id: paymentId,
    p_bank_code: account.bankCode,
    p_account_no: account.account,
    p_account_masked: account.masked,
  })
  if (error) {
    if (error.message in STATUS_BY_CODE) throw createError({ statusCode: STATUS_BY_CODE[error.message], statusMessage: error.message, data: { code: error.message } })
    dbError('create_extra_refund', error)
  }

  const r = data as { refund_id: number, amount: number }
  return { refund: await sendRefund(r.refund_id, account.bankCode, account.account, r.amount) }
})
