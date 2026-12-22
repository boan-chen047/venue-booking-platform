// 時段規則（02 選擇器、功能清單 B1-Q1），前端選擇器和後端 GET /api/venues 共用。
// 一小時一個時段；開始前 15 分鐘截止預約；一次最多 3 小時；可以訂今天起 30 天內。
// 開放時間每個場地自己設（venues.open_hour、close_hour，後台 D1 可以改），新場地預設 09:00–21:00。
// 下面跟開放時間有關的函式都收一個 range（開門、關門的整點），沒傳就用預設 09:00–21:00。
// 一律用台北時間（UTC+8，沒有日光節約），不管瀏覽器或伺服器在哪個時區。

/** 新場地預設的開門、關門整點（D1 規則 1）；不是所有場地都一樣，要用場地自己的 open_hour、close_hour */
export const OPEN_HOUR = 9
export const CLOSE_HOUR = 21
export const CUTOFF_MINUTES = 15
export const MAX_HOURS = 3
export const DAYS_AHEAD = 30

export interface Slot {
  date: string // YYYY-MM-DD（台北日期）
  hour: number // 開始的整點，在場地的開放時間內
  hours: number // 時數，1～3
}

/** 開放時間：open 點開門、close 點關門（最後一個時段是 close - 1 點開始） */
export interface OpenRange {
  open: number
  close: number
}

export const DEFAULT_RANGE: OpenRange = { open: OPEN_HOUR, close: CLOSE_HOUR }

/** 場地資料表的 open_hour、close_hour → OpenRange */
export function venueRange(v: { open_hour: number, close_hour: number }): OpenRange {
  return { open: v.open_hour, close: v.close_hour }
}

/**
 * 好幾個場地的開放時間（首頁的時段選單用）：去掉重複的，一個都沒有就用預設。
 * 不合併成「最早開門到最晚關門」：A 開 09～12、B 開 14～21 時，12、13 點沒有任何場地開，不該列出來
 */
export function distinctRanges(ranges: OpenRange[]): OpenRange[] {
  if (!ranges.length) return [DEFAULT_RANGE]
  const seen = new Map(ranges.map(r => [`${r.open}-${r.close}`, r]))
  return [...seen.values()].sort((a, b) => a.open - b.open || a.close - b.close)
}

/** 下面的函式收一個場地的開放時間，或好幾個場地的（任何一個有開就算） */
type Ranges = OpenRange | OpenRange[]
const toList = (r: Ranges): OpenRange[] => (Array.isArray(r) ? (r.length ? r : [DEFAULT_RANGE]) : [r])

/** [start, end) 跟 [open, close) 重疊幾小時（暫停開放只算在開放時間內的部分，報表、預約總覽用） */
export function overlapHours(start: number, end: number, open: number, close: number): number {
  return Math.max(0, Math.min(end, close) - Math.max(start, open))
}

/** 從 hour 開始連續 hours 小時，整段都在開放時間內 */
export function isWithinHours(hour: number, hours: number, range: OpenRange): boolean {
  return hour >= range.open && hour + hours <= range.close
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

/** 這天還能選的開始時間：今天只列還沒過截止的，其他天列整天（好幾個場地時，至少一個場地有開的整點） */
export function bookableHours(date: string, now: Date = new Date(), range: Ranges = DEFAULT_RANGE): number[] {
  const list = toList(range)
  const hours: number[] = []
  for (let h = 0; h < 24; h++) {
    if (list.some(r => h >= r.open && h < r.close) && isBookable(date, h, now)) hours.push(h)
  }
  return hours
}

/** 從 hour 開始最多能選幾小時（不能超過關門時間；好幾個場地時，取能整段接下來的那個最長的） */
export function maxHours(hour: number, range: Ranges = DEFAULT_RANGE): number {
  const fits = toList(range).filter(r => hour >= r.open && hour < r.close).map(r => r.close - hour)
  return fits.length ? Math.min(MAX_HOURS, Math.max(...fits)) : 0
}

/**
 * 沒選時段時預設顯示的：下一個還能預約的時段。
 * 往後找幾天（不是固定「明天開門那一場」）：場地 00:00 開門時，23:45 之後明天 00:00 那場也過了截止
 */
export function defaultSlot(now: Date = new Date(), range: Ranges = DEFAULT_RANGE): Slot {
  const today = taipeiDate(now.getTime())
  for (let d = 0; d <= 2; d++) {
    const date = addDays(today, d)
    const first = bookableHours(date, now, range)[0]
    if (first !== undefined) return { date, hour: first, hours: 1 }
  }
  return { date: addDays(today, 1), hour: toList(range)[0]!.open, hours: 1 }
}

/**
 * 日期選項：今天起 30 天（含今天），最後一天固定是今天起第 30 天，每天 00:00 才多開放一天（02 營運預設值）。
 * 今天最後一場過了截止就不列今天，所以晚上會只有 29 天。
 * 之前寫成「從第一個還能訂的那天起 30 天」，晚上 20:45 之後會提早把第 31 天開放出來（11/13 修正）。
 */
export function dateOptions(now: Date = new Date(), range: Ranges = DEFAULT_RANGE): string[] {
  const today = taipeiDate(now.getTime())
  const start = defaultSlot(now, range).date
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

/**
 * 台灣時間「2026/12/06 14:15」。畫面上的日期時間都用這個，不用 toLocaleString('zh-TW')：
 * 不同版本的 Node、瀏覽器（ICU）排出來的空白、分隔字元不一樣，伺服器和瀏覽器的文字可能對不起來（12/21、12/22）
 */
export function taipeiDateTime(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(iso))
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]))
  return `${p.year}/${p.month}/${p.day} ${p.hour}:${p.minute}`
}
