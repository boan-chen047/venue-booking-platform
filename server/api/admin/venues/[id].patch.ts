// PATCH /api/admin/venues/{id}：修改場地（04 API 表 D1，D1 規則 2～4）。只帶要改的欄位。
// 停用、縮短開放時間時有預約（待付款、付款確認中、已付款、取消中）落在範圍外 → 409 BOOKING_CONFLICT，data.conflicts 列出這些預約。
// 檢查、寫入、操作紀錄（每一類改了的欄位一筆）在 admin_update_venue 同一個交易（migration 017）。
import type { AdminVenuePatch } from '#shared/types/admin'

const TEXT_MAX: Record<string, number> = { name: 50, type: 30, equipment: 2000, notes: 2000 }

export default defineEventHandler(async (event): Promise<{ changed: boolean }> => {
  const admin = await requireAdmin(event)
  const id = idParam(event)
  const body = ((await readBody<AdminVenuePatch>(event)) ?? {}) as Record<string, unknown>

  // 只收認得的欄位，型別不對就 400（資料庫函式會再檢查一次範圍）
  const changes: Record<string, unknown> = {}
  for (const key of Object.keys(TEXT_MAX)) {
    const v = textField(body, key, TEXT_MAX[key])
    if (v !== undefined) changes[key] = v
  }
  for (const key of ['capacity', 'price_per_hour', 'open_hour', 'close_hour']) {
    const v = intField(body, key)
    checkVenueRange(key, v)
    if (v !== undefined) changes[key] = v
  }
  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') adminFail('VALIDATION_FAILED', { field: 'is_active' })
    changes.is_active = body.is_active
  }
  if (!Object.keys(changes).length) adminFail('VALIDATION_FAILED', { field: 'body' })

  const r = await callAdminFunction<{ changed: boolean }>('admin_update_venue', { p_admin_id: admin.id, p_venue_id: id, p_changes: changes })
  return { changed: r.changed }
})
