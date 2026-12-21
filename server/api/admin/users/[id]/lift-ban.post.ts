// POST /api/admin/users/{id}/lift-ban：提前解除禁約（04 API 表 D4，D4 規則 4）。
// 未付款、取消太多次兩種禁約都可以解除（12/21 決定）；未付款次數歸零，今天取消待付款的次數也重新算。
// 沒在禁約中 → 409 INVALID_STATE。寫入和操作紀錄在 admin_lift_ban 同一個交易（migration 024）。
export default defineEventHandler(async (event): Promise<{ ok: true }> => {
  const admin = await requireAdmin(event)
  await callAdminFunction('admin_lift_ban', { p_admin_id: admin.id, p_user_id: idParam(event) })
  return { ok: true }
})
