// POST /api/admin/announcements/{id}/move：調整公告順序（12/21 使用者決定改成手動排序，取代「依開始日由新到舊」）。
// 內容 { direction }：'forward'（往前）或 'backward'（往後），跟還沒結束的公告裡旁邊那一則對調（跟場地照片一樣，不做拖拉）。
// 第一則往前、最後一則往後 → 400 VALIDATION_FAILED（field: position）；已經結束 → 409 INVALID_STATE；不存在 → 404。
const OFFSET: Record<string, number> = { forward: -1, backward: 1 }

export default defineEventHandler(async (event): Promise<{ ok: true }> => {
  const admin = await requireAdmin(event)
  const id = idParam(event)
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const offset = typeof body.direction === 'string' && Object.hasOwn(OFFSET, body.direction) ? OFFSET[body.direction] : undefined
  if (offset === undefined) adminFail('VALIDATION_FAILED', { field: 'position' })
  await callAdminFunction('admin_move_announcement', { p_admin_id: admin.id, p_id: id, p_offset: offset })
  return { ok: true }
})
