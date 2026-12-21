// POST /api/admin/announcements：發布公告（04 API 表 D5）。內容 { title, note, start_date, end_date }，日期是台灣日期。
// 結束日必填、不能早於開始日（D5-Q1）→ 400 VALIDATION_FAILED。新發布的排在最前面（12/21 改成手動排序）。
// 寫入、操作紀錄在 admin_create_announcement 同一個交易（migration 025）。回 { id }。
export default defineEventHandler(async (event): Promise<{ id: number }> => {
  const admin = await requireAdmin(event)
  const f = await readAnnouncementForm(event)
  const r = await callAdminFunction<{ id: number }>('admin_create_announcement', {
    p_admin_id: admin.id, p_title: f.title, p_note: f.note, p_start_date: f.start_date, p_end_date: f.end_date,
  })
  return { id: Number(r.id) }
})
