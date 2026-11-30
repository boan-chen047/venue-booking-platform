// POST /api/admin/venues/{id}/photos/move：調整照片順序（04 API 表 D1，D1 規則 5，Q7：用「往前」「往後」，不做拖拉）。
// 內容 { url, direction }：direction 是 'forward'（往前）或 'backward'（往後），跟旁邊那張對調。
// 第一張往前、最後一張往後 → 400 VALIDATION_FAILED（field: position）；照片不在這個場地 → 404。回 { photo_urls }。
import { photoName } from '#shared/utils/venuePhotos'

const OFFSET: Record<string, number> = { forward: -1, backward: 1 }

export default defineEventHandler(async (event): Promise<{ photo_urls: string[] }> => {
  const admin = await requireAdmin(event)
  const id = idParam(event)
  const body = ((await readBody(event)) ?? {}) as Record<string, unknown>
  const url = textField(body, 'url', 2000)
  if (!url) adminFail('VALIDATION_FAILED', { field: 'photo' })
  const offset = typeof body.direction === 'string' && Object.hasOwn(OFFSET, body.direction) ? OFFSET[body.direction] : undefined
  if (offset === undefined) adminFail('VALIDATION_FAILED', { field: 'position' })

  const r = await callAdminFunction<{ photo_urls: string[] }>('admin_move_venue_photo', {
    p_admin_id: admin.id, p_venue_id: id, p_url: url, p_offset: offset, p_name: photoName(url),
  })
  return { photo_urls: r.photo_urls }
})
