// POST /api/bookings：送出預約（04 API 表 B2）。成功就鎖住時段、保留 15 分鐘等付款；金額由後端計算。
//
// 分兩段檢查：
//   1. 時間規則（30 天內、開場前 15 分鐘、最多 3 小時）在這裡用 shared/utils/slot.ts 檢查，跟前端同一份程式。
//   2. 會被搶的東西（停權、禁約、待付款筆數、時段）和場地的開放時間交給資料庫函式 create_booking，
//      鎖住場地後在同一個交易裡檢查並寫入（016 起：後台改開放時間時兩邊互相等，不會用到舊的設定）。
import type { CreateBookingBody, CreateBookingResult } from '#shared/types/venue'
import { MAX_HOURS, dateOptions, isBookable } from '#shared/utils/slot'

// 日期選項用整天（00:00～24:00）算：各場地開放時間不同，這裡只擋「超過 30 天、已過截止」，
// 開放時間由 create_booking 看場地自己的設定。用預設 09:00～21:00 算的話，晚上 19:45 之後
// 會把「今天」整天排除，開到 22:00 的場地 21:00 那場就訂不到
const WHOLE_DAY = { open: 0, close: 24 }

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
  // 確認是誰之後才計次：每個帳號每分鐘 6 次（02 流程圖 6）
  limitBooking(event, member)
  const userId = member.id

  const body = (await readBody<Partial<CreateBookingBody>>(event)) ?? {}
  // 整數欄位只收數字（或只有數字的文字）：Number(null)、Number(false) 都是 0，00:00 開門的場地會被當成選了 00:00
  const int = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && /^\d{1,10}$/.test(v)) ? Number(v) : Number.NaN)
  const venueId = int(body.venue_id)
  const date = String(body.date ?? '')
  const hour = int(body.start_hour)
  const hours = int(body.hours)

  // 欄位格式不對
  if (!Number.isInteger(venueId) || venueId <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(hour) || !Number.isInteger(hours)) {
    throw createError({ statusCode: 400, statusMessage: 'VALIDATION_FAILED', data: { code: 'VALIDATION_FAILED' } })
  }
  // 格式對，但不符合時間規則
  if (!dateOptions(new Date(), WHOLE_DAY).includes(date) || hours < 1 || hours > MAX_HOURS || hour < 0 || hour + hours > 24 || !isBookable(date, hour)) fail('SLOT_NOT_BOOKABLE')

  // 先把這個人自己過期的待付款照逾時處理（記未付款次數、到 3 次就禁約），再送出預約（migration 010）。
  // 以時間為準，不等排程：不然沒人再訂那幾個時段的話，次數一直不會記，永遠不會被禁約。
  // 分開呼叫是因為 create_booking 發現禁約會 raise，整個交易取消，剛記上的次數也會跟著不見。
  const { error: expireError } = await useDb().rpc('expire_user_bookings', { p_user_id: userId })
  if (expireError) dbError('expire_user_bookings', expireError)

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
      // 原因重新讀一次：可能是上面 expire_user_bookings 剛禁約的，member 是那之前讀的
      if (error.message === 'BANNED') {
        const { data: u } = await useDb().from('users').select('ban_reason').eq('id', userId).maybeSingle()
        fail('BANNED', { banned_until: new Date(error.details).toISOString(), ban_reason: (u?.ban_reason ?? member.ban_reason) === 'cancel_limit' ? 'cancel_limit' : 'unpaid' })
      }
      if (error.message === 'SUSPENDED') fail('SUSPENDED', { reason: error.details })
      fail(error.message)
    }
    dbError('create_booking', error)
  }

  const r = data as { id: number, amount: number, expires_at: string }
  setResponseStatus(event, 201)
  return { id: r.id, amount: r.amount, hold_expires_at: new Date(r.expires_at).toISOString() }
})
