// 後台會改資料的動作共用：呼叫資料庫函式（migration 017）、把錯誤換成 HTTP 回應。
// 每個動作的檢查、寫入、操作紀錄都在資料庫函式的同一個交易裡（04 第三章、E3），這裡只轉參數、整理回應。
import type { AdminBookingConflict } from '#shared/types/admin'

/** 資料庫函式丟出的錯誤代碼 → HTTP 狀態碼 */
const STATUS_BY_CODE: Record<string, number> = {
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION_FAILED: 400,
  BOOKING_CONFLICT: 409,
  CLOSURE_OVERLAP: 409,
  CLOSURE_STARTED: 409,
  SLOT_BUSY: 409,
  // 場地照片（migration 018）
  PHOTO_TYPE: 400,
  PHOTO_SIZE: 400,
  PHOTO_LIMIT: 409,
  // 重新查詢退款（migration 021）：狀態已經改變（核實金額不符 12/08 起後台不做，資料庫函式留著）
  INVALID_STATE: 409,
  // 會員管理（migration 024）
  CANNOT_SUSPEND_ADMIN: 409,
}

export function adminFail(code: string, extra: Record<string, unknown> = {}): never {
  throw createError({ statusCode: STATUS_BY_CODE[code] ?? 400, statusMessage: code, data: { code, ...extra } })
}

interface RawConflict {
  booking_id: number
  user_id: number
  date: string
  start_hour: number
  hours: number
  status: AdminBookingConflict['status']
  expires_at: string | null
}

/**
 * 呼叫一支後台資料庫函式（都回 { ok, ... }）：
 *   - 我們自己 raise 的錯誤代碼（FORBIDDEN、VALIDATION_FAILED…）→ 對應的 HTTP 錯誤，VALIDATION_FAILED 帶欄位名
 *   - { ok: false, code: 'BOOKING_CONFLICT', conflicts } → 409，衝突的預約補上遮罩後的顧客姓名、場地名稱
 * 成功回函式的結果。
 */
export async function callAdminFunction<T extends Record<string, unknown>>(
  name: 'admin_create_venue' | 'admin_update_venue' | 'admin_create_closure' | 'admin_cancel_closure'
    | 'admin_add_venue_photo' | 'admin_delete_venue_photo' | 'admin_move_venue_photo'
    | 'admin_suspend_user' | 'admin_unsuspend_user' | 'admin_lift_ban'
    | 'admin_create_announcement' | 'admin_update_announcement' | 'admin_delete_announcement' | 'admin_move_announcement',
  args: Record<string, unknown>,
): Promise<T> {
  const db = useDb()
  // 函式名稱、參數在呼叫端都是寫死的，這裡不讓型別擋住共用
  const { data, error } = await (db.rpc as (fn: string, a: Record<string, unknown>) => ReturnType<typeof db.rpc>)(name, args)
  if (error) {
    if (error.message in STATUS_BY_CODE) adminFail(error.message, error.details ? { field: error.details } : {})
    dbError(name, error)
  }
  const r = data as unknown as { ok: boolean, code?: string, conflicts?: RawConflict[] } & T
  if (!r.ok && r.code === 'BOOKING_CONFLICT') adminFail('BOOKING_CONFLICT', { conflicts: await describeConflicts(r.conflicts ?? []) })
  return r
}

/** 衝突的預約 → 畫面上的「小○ A 羽球場 11/10 18:00（已付款）」要用的資料 */
async function describeConflicts(raw: RawConflict[]): Promise<AdminBookingConflict[]> {
  if (!raw.length) return []
  const db = useDb()
  const ids = raw.map(c => c.booking_id)
  const { data, error } = await db.from('bookings')
    .select('id, user:users(name, deleted_at), venue:venues(name)')
    .in('id', ids)
  // 補查姓名、場地名稱失敗：衝突已經確定了，照樣回 409 和日期、時段、狀態，名稱改用通用文字，
  // 不要因為補查失敗變成 500「系統錯誤」，管理者才知道是被預約擋下（12/03 檢查 R4-10）
  if (error) console.error('[admin.conflicts] 補查名稱失敗：', error.message)
  const byId = new Map((error ? [] : data ?? []).map(b => [b.id, b]))
  return raw.map((c) => {
    const b = byId.get(c.booking_id)
    return {
      booking_id: c.booking_id,
      customer: b ? customerLabel(b.user) : '顧客',
      venue_name: b?.venue?.name ?? '',
      date: c.date,
      start_hour: c.start_hour,
      hours: c.hours,
      status: c.status,
      hold_expires_at: c.expires_at ? new Date(c.expires_at).toISOString() : null,
    }
  })
}

/**
 * 請求內容裡的整數欄位：沒帶（undefined）回 undefined；帶了就一定要是整數（數字，或只有數字的文字），
 * null、空字串、布林、陣列、小數、超出資料庫 int 範圍的都回 400。
 * 明確帶了錯的值不能當成「沒帶」：不然填錯的價格會被默默忽略、套用預設值
 */
export function intField(body: Record<string, unknown>, key: string): number | undefined {
  const v = body[key]
  if (v === undefined) return undefined
  const ok = (typeof v === 'number' && Number.isInteger(v)) || (typeof v === 'string' && /^-?\d{1,10}$/.test(v.trim()))
  const n = ok ? Number(v) : Number.NaN
  if (!ok || n < -2147483648 || n > 2147483647) adminFail('VALIDATION_FAILED', { field: key })
  return n
}

/**
 * 場地數字欄位的範圍：API 先擋，不然像人數 50000 會在資料庫檢查前就超出 smallint 變成 500。
 * 資料庫函式還會再檢查一次（規則只是同一組數字）
 */
const VENUE_RANGES: Record<string, [number, number, string]> = {
  capacity: [1, 999, 'capacity'],
  price_per_hour: [1, 100000, 'price_per_hour'],
  open_hour: [0, 23, 'hours'],
  close_hour: [1, 24, 'hours'],
}
export function checkVenueRange(key: string, value: number | undefined): void {
  const r = VENUE_RANGES[key]
  if (r && value !== undefined && (value < r[0] || value > r[1])) adminFail('VALIDATION_FAILED', { field: r[2] })
}

/** 真的存在的日期（YYYY-MM-DD）：2026-02-30 這種 Date.parse 會自動進位成 3 月的，也要擋 */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  // 年份限在 2000～2999：0000 年資料庫不收、9999-12-31 的隔天算不出來
  const year = Number(value.slice(0, 4))
  if (year < 2000 || year > 2999) return false
  const t = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === value
}

/** 請求內容裡的文字欄位：沒帶回 undefined；帶了但不是文字（包括 null）就回 400 */
export function textField(body: Record<string, unknown>, key: string, max = 2000): string | undefined {
  const v = body[key]
  if (v === undefined) return undefined
  if (typeof v !== 'string' || v.length > max) adminFail('VALIDATION_FAILED', { field: key })
  return v
}

/** 網址上的編號（/api/admin/venues/3） */
export function idParam(event: Parameters<typeof getRouterParam>[0], name = 'id'): number {
  const id = Number(getRouterParam(event, name))
  // 超過安全整數的（手打很長的數字）也當成找不到，不然送進資料庫會變成 500
  if (!Number.isSafeInteger(id) || id <= 0) adminFail('NOT_FOUND')
  return id
}
