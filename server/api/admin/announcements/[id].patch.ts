// PATCH /api/admin/announcements/{id}：修改公告（04 API 表 D5）。內容跟發布一樣，四個欄位整張表單送。
// 什麼都沒變不寫、不記（changed: false）。不存在 → 404。回 { changed }。
export default defineEventHandler(async (event): Promise<{ changed: boolean }> => {
  const admin = await requireAdmin(event)
  const id = idParam(event)
  const f = await readAnnouncementForm(event)
  const r = await callAdminFunction<{ changed: boolean }>('admin_update_announcement', {
    p_admin_id: admin.id, p_id: id, p_title: f.title, p_note: f.note, p_start_date: f.start_date, p_end_date: f.end_date,
  })
  return { changed: r.changed === true }
})
