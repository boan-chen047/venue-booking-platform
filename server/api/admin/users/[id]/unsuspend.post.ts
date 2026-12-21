// POST /api/admin/users/{id}/unsuspend：解除停權（04 API 表 D4，D4 規則 2）。沒被停權 → 409 INVALID_STATE。
// 寫入和操作紀錄在 admin_unsuspend_user 同一個交易（migration 024）。
export default defineEventHandler(async (event): Promise<{ ok: true }> => {
  const admin = await requireAdmin(event)
  await callAdminFunction('admin_unsuspend_user', { p_admin_id: admin.id, p_user_id: idParam(event) })
  return { ok: true }
})
