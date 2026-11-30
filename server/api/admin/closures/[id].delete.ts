// DELETE /api/admin/closures/{id}：取消暫停開放（04 API 表 D1，Q5 11/27 決定）。
// 只能取消還沒開始的，取消後時段馬上重新開放；已經開始的 → 409 CLOSURE_STARTED（已經影響過顧客，留著當紀錄）。
// 檢查、刪除、操作紀錄在 admin_cancel_closure 同一個交易（migration 017）。
export default defineEventHandler(async (event): Promise<{ ok: true }> => {
  const admin = await requireAdmin(event)
  const id = idParam(event)
  await callAdminFunction('admin_cancel_closure', { p_admin_id: admin.id, p_closure_id: id })
  return { ok: true }
})
