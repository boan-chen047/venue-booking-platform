// POST /api/admin/payments/{id}/accept-mismatch：管理者核實一筆「金額不符」的付款（12/07 ACID 檢查 F1）。
// 金額不符代表綠界實際收到的金額跟預約金額不一樣，不能自動退（不知道哪個數字才對，兩人第 2 輪）；
// 管理者到綠界後台核對實收金額後按這個，這筆就改成「已收款、要退」，顧客在付／退款填帳戶，退回綠界實際收到的金額。
// 改狀態和操作紀錄在 admin_accept_mismatch 同一個交易（migration 021）。
// body 帶管理者畫面上看到、核對過的實收金額和綠界交易編號 { received_amount, ecpay_trade_no }：資料庫裡的跟它不一樣（核對後、按下前被別的通知改掉）就 409，
// 請管理者重新整理再核對（Codex 第 3 輪）。待付款、付款失敗的金額不符都可以核實。

export default defineEventHandler(async (event): Promise<{ ok: true }> => {
  const admin = await requireAdmin(event)
  const id = idParam(event)
  const body = (await readBody(event).catch(() => null) ?? {}) as { received_amount?: unknown, ecpay_trade_no?: unknown }
  const received = body.received_amount
  if (typeof received !== 'number' || !Number.isInteger(received) || received <= 0) adminFail('VALIDATION_FAILED', { field: 'received_amount' })
  // 綠界交易編號跟實收金額是同一份證據，一起比對（Codex 第 5 輪）；沒有編號的送空字串
  const tradeNo = typeof body.ecpay_trade_no === 'string' ? body.ecpay_trade_no : ''
  const { error } = await useDb().rpc('admin_accept_mismatch', { p_admin_id: admin.id, p_payment_id: id, p_received_amount: received, p_ecpay_trade_no: tradeNo })
  if (error) {
    if (['FORBIDDEN', 'NOT_FOUND', 'INVALID_STATE'].includes(error.message)) adminFail(error.message)
    dbError('admin_accept_mismatch', error)
  }
  return { ok: true }
})
