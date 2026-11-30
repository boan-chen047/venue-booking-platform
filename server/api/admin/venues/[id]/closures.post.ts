// POST /api/admin/venues/{id}/closures：新增暫停開放（04 API 表 D1，D1 規則 6）。
// 原因必填、只有後台看得到；開始時間要還沒到；範圍內有預約 → 409 BOOKING_CONFLICT（保留中的附保留到期時間）；
// 跟已有的暫停開放重疊 → 409 CLOSURE_OVERLAP；時段剛好被別人的交易占著 → 409 SLOT_BUSY（再試一次）。
// 期限過了的待付款不算衝突，資料庫先照逾時處理。檢查、寫入、操作紀錄在 admin_create_closure 同一個交易（migration 017）。
import type { AdminClosureCreate } from '#shared/types/admin'

export default defineEventHandler(async (event): Promise<{ id: number }> => {
  const admin = await requireAdmin(event)
  const id = idParam(event)
  const body = ((await readBody<Partial<AdminClosureCreate>>(event)) ?? {}) as Record<string, unknown>

  const date = textField(body, 'date', 10)
  if (!date || !isCalendarDate(date)) adminFail('VALIDATION_FAILED', { field: 'date' })
  const start = intField(body, 'start_hour')
  const end = intField(body, 'end_hour')
  if (start === undefined || end === undefined) adminFail('VALIDATION_FAILED', { field: 'hours' })
  const reason = textField(body, 'reason', 200)
  if (!reason?.trim()) adminFail('VALIDATION_FAILED', { field: 'reason' })

  const r = await callAdminFunction<{ id: number }>('admin_create_closure', {
    p_admin_id: admin.id, p_venue_id: id, p_date: date, p_start_hour: start, p_end_hour: end, p_reason: reason,
  })
  setResponseStatus(event, 201)
  return { id: r.id }
})
