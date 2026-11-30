// POST /api/admin/venues：新增場地（04 API 表 D1，D1 規則 1）。
// 價格、開放時間沒填用預設（每小時 300、09:00～21:00）；檢查、寫入、操作紀錄在 admin_create_venue 同一個交易（migration 017）。
import type { AdminVenueCreate } from '#shared/types/admin'

export default defineEventHandler(async (event): Promise<{ id: number }> => {
  const admin = await requireAdmin(event)
  const body = (await readBody<Partial<AdminVenueCreate>>(event)) ?? {}
  const b = body as Record<string, unknown>

  const name = textField(b, 'name', 50)
  const type = textField(b, 'type', 30)
  const capacity = intField(b, 'capacity')
  const price = intField(b, 'price_per_hour')
  const openHour = intField(b, 'open_hour')
  const closeHour = intField(b, 'close_hour')
  if (!name?.trim()) adminFail('VALIDATION_FAILED', { field: 'name' })
  if (!type?.trim()) adminFail('VALIDATION_FAILED', { field: 'type' })
  if (capacity === undefined) adminFail('VALIDATION_FAILED', { field: 'capacity' })
  checkVenueRange('capacity', capacity)
  checkVenueRange('price_per_hour', price)
  checkVenueRange('open_hour', openHour)
  checkVenueRange('close_hour', closeHour)

  const r = await callAdminFunction<{ id: number }>('admin_create_venue', {
    p_admin_id: admin.id,
    p_name: name,
    p_type: type,
    p_capacity: capacity,
    p_price_per_hour: price,
    p_open_hour: openHour,
    p_close_hour: closeHour,
    p_equipment: textField(b, 'equipment') ?? '',
    p_notes: textField(b, 'notes') ?? '',
  })
  setResponseStatus(event, 201)
  return { id: r.id }
})
