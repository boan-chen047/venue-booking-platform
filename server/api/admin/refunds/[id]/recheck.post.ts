// POST /api/admin/refunds/{id}/recheck：後台「重新查詢」（C4-Q2、審查報告 H1；12/07 ACID 檢查 F12）。
// 確認中超過 30 分鐘的退款，排程和顧客的退款結果頁都不再自動查；管理者按這個，用原本的序號向銀行再查一次：
//   已轉出 → 退款成功；帳號有誤 → 退款失敗；沒轉出去 → 自動重轉；銀行還是沒回覆 → 維持確認中
// 只能查確認中、而且改成確認中滿 5 秒的（不能在轉帳剛送出時去查）；處理中、已經有結果的回 409 INVALID_STATE。
// 有改到狀態的話，資料庫在同一個交易寫操作紀錄（只記有改變的，第 9 題的建議做法）。
// 回傳這次的結果：changed 狀態變了、waiting 銀行還沒有回覆。

export default defineEventHandler(async (event): Promise<{ result: 'changed' | 'waiting' }> => {
  const admin = await requireAdmin(event)
  const id = idParam(event)
  const { data: f, error } = await useDb().from('refunds').select('id, status, amount, created_at, confirming_since').eq('id', id).maybeSingle()
  if (error) dbError('admin.refund.recheck', error)
  if (!f) adminFail('NOT_FOUND')
  if (f.status !== 'confirming' || !shouldConfirm(f, Date.now(), true)) adminFail('INVALID_STATE')
  return { result: await confirmRefund(f, admin.id) }
})
