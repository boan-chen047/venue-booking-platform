// DELETE /api/admin/announcements/{id}：刪除公告（04 API 表 D5），首頁馬上看不到。哪種狀態都可以刪；不存在 → 404。
// 刪除、操作紀錄在 admin_delete_announcement 同一個交易（migration 025）。
export default defineEventHandler(async (event): Promise<{ ok: true }> => {
  const admin = await requireAdmin(event)
  const id = idParam(event)
  await callAdminFunction('admin_delete_announcement', { p_admin_id: admin.id, p_id: id })
  return { ok: true }
})
