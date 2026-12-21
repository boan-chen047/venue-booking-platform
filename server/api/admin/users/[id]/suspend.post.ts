// POST /api/admin/users/{id}/suspend：停權（04 API 表 D4，D4 規則 2）。請求帶 reason（必填，最多 200 字）；沒有期限。
// 對象是管理者 → 409 CANNOT_SUSPEND_ADMIN；已經停權 → 409 INVALID_STATE。
// 檢查、寫入、操作紀錄在 admin_suspend_user 同一個交易（migration 024）。
export default defineEventHandler(async (event): Promise<{ ok: true }> => {
  const admin = await requireAdmin(event)
  const id = idParam(event)
  const body = ((await readBody<{ reason?: unknown }>(event)) ?? {}) as Record<string, unknown>
  const reason = textField(body, 'reason', 200)
  if (!reason?.trim()) adminFail('VALIDATION_FAILED', { field: 'reason' })
  await callAdminFunction('admin_suspend_user', { p_admin_id: admin.id, p_user_id: id, p_reason: reason })
  return { ok: true }
})
