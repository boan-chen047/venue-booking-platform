// POST /api/bookings：送出預約（04 API 表 B2）。整段都空著才成功，成功就保留 15 分鐘等付款；金額由後端計算。
// ⚠ 現在是假的：沒有檢查登入、停權、同時最多 2 筆待付款；接上 Supabase 後改成在資料庫交易裡鎖住時段。
import type { CreateBookingBody, CreateBookingResult } from '#shared/types/venue'
import { dateOptions, isBookable, maxHours } from '#shared/utils/slot'

export default defineEventHandler(async (event): Promise<CreateBookingResult> => {
  const body = (await readBody<Partial<CreateBookingBody>>(event)) ?? {}
  const venue = VENUES.find(v => v.id === Number(body.venue_id))
  const date = String(body.date ?? '')
  const hour = Number(body.start_hour)
  const hours = Number(body.hours)
  if (!venue || !dateOptions().includes(date) || !Number.isInteger(hour) || !Number.isInteger(hours)
    || hours < 1 || hours > maxHours(hour) || !isBookable(date, hour)) {
    throw createError({ statusCode: 400, statusMessage: 'INVALID_SLOT' })
  }
  const r = createHold(venue.id, date, hour, hours)
  // 409：有人先送出了。data 帶被搶走的整點，畫面上說「15:00 剛剛被別人保留了」
  if (!r.ok) throw createError({ statusCode: 409, statusMessage: 'SLOT_TAKEN', data: { hour: r.takenHour } })
  return { id: r.id, amount: venue.price_per_hour * hours, hold_expires_at: new Date(r.expires).toISOString() }
})
