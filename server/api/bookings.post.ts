// POST /api/bookings：送出預約（04 API 表 B2）。成功就鎖住時段、保留 15 分鐘等付款；金額由後端計算。
//
// 分兩段檢查：
//   1. 時間規則（30 天內、開場前 15 分鐘、最多 3 小時）在這裡用 shared/utils/slot.ts 檢查，跟前端同一份程式。
//   2. 會被搶的東西（停權、禁約、待付款筆數、時段）交給資料庫函式 create_booking，在同一個交易裡檢查並寫入。
import type { CreateBookingBody, CreateBookingResult } from '#shared/types/venue'
import { dateOptions, isBookable, maxHours } from '#shared/utils/slot'

// 資料庫函式丟出的錯誤代碼 → HTTP 狀態碼（04 第三章（一）4 的錯誤代碼表）
const STATUS_BY_CODE: Record<string, number> = {
  UNAUTHENTICATED: 401,
  SUSPENDED: 403,
  BANNED: 403,
  NOT_FOUND: 404,
  SLOT_TAKEN: 409,
  PENDING_LIMIT: 409,
  SLOT_NOT_BOOKABLE: 422,
}

function fail(code: string, extra: Record<string, unknown> = {}): never {
  throw createError({ statusCode: STATUS_BY_CODE[code] ?? 400, statusMessage: code, data: { code, ...extra } })
}

export default defineEventHandler(async (event): Promise<CreateBookingResult> => {
  // 「顧客」權限：要登入，而且已完成第一次登入（沒登入 401、還沒填完資料 403）
  const member = await requireMember(event)
  const userId = member.id

  const body = (await readBody<Partial<CreateBookingBody>>(event)) ?? {}
  const venueId = Number(body.venue_id)
  const date = String(body.date ?? '')
  const hour = Number(body.start_hour)
  const hours = Number(body.hours)

  // 欄位格式不對
  if (!Number.isInteger(venueId) || venueId <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(hour) || !Number.isInteger(hours)) {
    throw createError({ statusCode: 400, statusMessage: 'VALIDATION_FAILED', data: { code: 'VALIDATION_FAILED' } })
  }
  // 格式對，但不符合時間規則
  if (!dateOptions().includes(date) || hours < 1 || hours > maxHours(hour) || !isBookable(date, hour)) fail('SLOT_NOT_BOOKABLE')

  const { data, error } = await useDb().rpc('create_booking', {
    p_user_id: userId, p_venue_id: venueId, p_date: date, p_start_hour: hour, p_hours: hours,
  })
  if (error) {
    // 我們自己 raise 的錯誤：message 是錯誤代碼，details 是附帶資訊
    if (error.message in STATUS_BY_CODE) {
      if (error.message === 'SLOT_TAKEN') {
        // 時段表同一格可能是別人的預約，也可能是暫停開放（兩者共用主鍵，見 migration 001）。
        // 暫停開放不是「被別人保留」，要告訴顧客是場館暫停開放（B2 R9）
        const hour = Number(error.details)
        const { data: slot } = await useDb().from('booking_slots').select('closure_id')
          .eq('venue_id', venueId).eq('date', date).eq('hour', hour).maybeSingle()
        if (slot?.closure_id) fail('SLOT_NOT_BOOKABLE', { reason: 'closed', hour })
        fail('SLOT_TAKEN', { hour })
      }
      // 禁約的原因（未付款 3 次／一天取消太多次）決定畫面上的說明；11/26 以前被禁約的原因是空的，當成未付款
      if (error.message === 'BANNED') fail('BANNED', { banned_until: new Date(error.details).toISOString(), ban_reason: member.ban_reason === 'cancel_limit' ? 'cancel_limit' : 'unpaid' })
      if (error.message === 'SUSPENDED') fail('SUSPENDED', { reason: error.details })
      fail(error.message)
    }
    dbError('create_booking', error)
  }

  const r = data as { id: number, amount: number, expires_at: string }
  setResponseStatus(event, 201)
  return { id: r.id, amount: r.amount, hold_expires_at: new Date(r.expires_at).toISOString() }
})
