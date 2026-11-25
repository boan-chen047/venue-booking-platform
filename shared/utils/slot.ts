// 時段規則（02 選擇器、功能清單 B1-Q1），前端選擇器和後端 GET /api/venues 共用。
// 營業 09:00–21:00，一小時一個時段；開始前 15 分鐘截止預約；一次最多 3 小時；可以訂今天起 30 天內。
// 一律用台北時間（UTC+8，沒有日光節約），不管瀏覽器或伺服器在哪個時區。

export const OPEN_HOUR = 9
export const CLOSE_HOUR = 21
export const CUTOFF_MINUTES = 15
export const MAX_HOURS = 3
export const DAYS_AHEAD = 30

export interface Slot {
  date: string // YYYY-MM-DD（台北日期）
  hour: number // 開始的整點，9～20
  hours: number // 時數，1～3
}

const TPE_OFFSET = 8 * 60 * 60 * 1000
const DAY = 24 * 60 * 60 * 1000
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

// 「台北日期 date 的 hour 點」是哪一刻
function slotStart(date: string, hour: number): number {
  return Date.parse(`${date}T00:00:00Z`) - TPE_OFFSET + hour * 60 * 60 * 1000
}

/** 台北的今天，YYYY-MM-DD */
export function todayTaipei(now: Date = new Date()): string {
  return taipeiDate(now.getTime())
}

function taipeiDate(t: number): string {
  return new Date(t + TPE_OFFSET).toISOString().slice(0, 10)
}

function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
}

/** 這個時段還沒過截止：開場前 15 分鐘整還可以，多一秒就不行（B2） */
export function isBookable(date: string, hour: number, now: Date = new Date()): boolean {
  return now.getTime() <= slotStart(date, hour) - CUTOFF_MINUTES * 60 * 1000
}

/**
 * 已付款的預約還能不能取消：開場前 15 分鐘以前（C2 R2）。跟預約的截止是同一條規則，
 * 剛好 15 分鐘整還可以，多一秒就不行。date、hour 是這筆預約的第一個小時。
 */
export function canCancelPaid(date: string, hour: number, now: Date = new Date()): boolean {
  return isBookable(date, hour, now)
}

/** 這個時段已經開始了（顯示「已過」；還沒開始但過了截止顯示「已過截止」） */
export function hasStarted(date: string, hour: number, now: Date = new Date()): boolean {
  return now.getTime() >= slotStart(date, hour)
}

/** 這天還能選的開始時間：今天只列還沒過截止的，其他天列整天 */
export function bookableHours(date: string, now: Date = new Date()): number[] {
  const hours: number[] = []
  for (let h = OPEN_HOUR; h < CLOSE_HOUR; h++) {
    if (isBookable(date, h, now)) hours.push(h)
  }
  return hours
}

/** 從 hour 開始最多能選幾小時（不能超過關門時間） */
export function maxHours(hour: number): number {
  return Math.min(MAX_HOURS, CLOSE_HOUR - hour)
}

/** 沒選時段時預設顯示的：下一個還能預約的時段 */
export function defaultSlot(now: Date = new Date()): Slot {
  const today = taipeiDate(now.getTime())
  const first = bookableHours(today, now)[0]
  if (first !== undefined) return { date: today, hour: first, hours: 1 }
  return { date: addDays(today, 1), hour: OPEN_HOUR, hours: 1 }
}

/**
 * 日期選項：今天起 30 天（含今天），最後一天固定是今天起第 30 天，每天 00:00 才多開放一天（02 營運預設值）。
 * 今天最後一場過了截止就不列今天，所以晚上會只有 29 天。
 * 之前寫成「從第一個還能訂的那天起 30 天」，晚上 20:45 之後會提早把第 31 天開放出來（11/13 修正）。
 */
export function dateOptions(now: Date = new Date()): string[] {
  const today = taipeiDate(now.getTime())
  const start = defaultSlot(now).date
  return Array.from({ length: DAYS_AHEAD }, (_, i) => addDays(today, i)).filter(d => d >= start)
}

/** 2026-11-08 → 11/08（日） */
export function formatSlotDate(date: string): string {
  const [, m, d] = date.split('-')
  const w = new Date(`${date}T00:00:00Z`).getUTCDay()
  return `${m}/${d}（${WEEKDAYS[w]}）`
}

/** 15 → 15:00 */
export function formatHour(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`
}
