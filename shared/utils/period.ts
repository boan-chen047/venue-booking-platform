// 後台「年、月、日分開查」（第 10 週《情境與畫面確認》畫面六，12/10 需求方確認付款記錄、退款記錄都用這一套）。
//   年一定要有；月、日可以不填：只填年看整年、填到月看整個月、三個都填看那一天。
//   大的沒填，小的不能填：沒填月，日不算數。
//   網址上沒帶年（第一次打開）＝這個月。
// 收據編號查詢不管年月日（免得日期填錯找不到），判斷在 receiptKeyword。
import { normalizeKeyword } from './keyword'

export interface Period {
  /** YYYY */
  year: string
  /** MM；null 是整年 */
  month: string | null
  /** DD；null 是整個月（或整年） */
  day: string | null
}

const pad = (n: number) => String(n).padStart(2, '0')

/** 這個月有幾天 */
export function daysInMonth(year: string, month: string): number {
  return new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate()
}

/** 網址上的 y、m、d → 要查的期間。格式不對的那一格當成沒填；today 是台北時間今天（YYYY-MM-DD） */
export function parsePeriod(q: { y?: unknown, m?: unknown, d?: unknown }, today: string): Period {
  const y = typeof q.y === 'string' && /^\d{4}$/.test(q.y) && Number(q.y) >= 2000 && Number(q.y) <= 2999 ? q.y : null
  if (!y) return { year: today.slice(0, 4), month: today.slice(5, 7), day: null }
  const m = typeof q.m === 'string' && /^\d{1,2}$/.test(q.m) && Number(q.m) >= 1 && Number(q.m) <= 12 ? pad(Number(q.m)) : null
  if (!m) return { year: y, month: null, day: null }
  const d = typeof q.d === 'string' && /^\d{1,2}$/.test(q.d) && Number(q.d) >= 1 && Number(q.d) <= daysInMonth(y, m) ? pad(Number(q.d)) : null
  return { year: y, month: m, day: d }
}

/** 期間最細可以選到哪一級：會員管理這種用不到「哪一天」的，選到月就好，日的選單鎖起來（12/22 使用者要求） */
export type PeriodFinest = 'year' | 'month' | 'day'

/** 後台查詢列的期間設定（app/components/QueryBar.vue） */
export interface PeriodOptions {
  /** 最細到哪一級，預設 day */
  finest?: PeriodFinest
  /** 年的選單最前面有「全部」（不限時間） */
  allowAll?: boolean
  /** 網址上沒帶年時看全部（要 allowAll）；不設就是看這個月 */
  defaultAll?: boolean
}

/**
 * 網址上的 y、m、d → 要查的期間；null 是「全部」（不限時間）。
 * y=all 是選了「全部」；比 finest 細的那幾格不算數（例如只到月，網址上的 d 不管）。
 */
export function parsePeriodFilter(q: { y?: unknown, m?: unknown, d?: unknown }, today: string, opts: PeriodOptions = {}): Period | null {
  if (opts.allowAll && (q.y === 'all' || (opts.defaultAll && (q.y === undefined || q.y === '')))) return null
  const p = parsePeriod(q, today)
  // 網址上沒帶年＝這個月；只到年的，這個月改成今年
  const finest = opts.finest ?? 'day'
  if (finest === 'year') return { year: p.year, month: null, day: null }
  if (finest === 'month') return { ...p, day: null }
  return p
}

/** 期間的日期範圍 [firstDate, endDate)（YYYY-MM-DD，台北時間的日曆） */
export function periodDates(p: Period): { firstDate: string, endDate: string } {
  const y = Number(p.year)
  if (!p.month) return { firstDate: `${p.year}-01-01`, endDate: `${y + 1}-01-01` }
  const m = Number(p.month)
  if (!p.day) return { firstDate: `${p.year}-${p.month}-01`, endDate: m === 12 ? `${y + 1}-01-01` : `${p.year}-${pad(m + 1)}-01` }
  const next = new Date(Date.UTC(y, m - 1, Number(p.day) + 1))
  return { firstDate: `${p.year}-${p.month}-${p.day}`, endDate: `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}` }
}

/** 期間的時間範圍 [from, to)（給 timestamptz 欄位比大小，台北時間 00:00 起算） */
export function periodRange(p: Period): { from: string, to: string } {
  const { firstDate, endDate } = periodDates(p)
  return { from: `${firstDate}T00:00:00+08:00`, to: `${endDate}T00:00:00+08:00` }
}

/** 「2026 年」「2026 年 11 月」「2026 年 11 月 6 日」；null 是「全部期間」 */
export function periodText(p: Period | null): string {
  if (!p) return '全部期間'
  return `${p.year} 年${p.month ? ` ${Number(p.month)} 月` : ''}${p.day ? ` ${Number(p.day)} 日` : ''}`
}

/**
 * 打的是收據編號：付款收據 R、退款收據 F 開頭接數字（R20261106-0001、F20261106-0001，打一部分也算）。
 * 回傳拿去資料庫比對的寫法；不是收據編號回 null。
 * 跟關鍵字一樣是模糊搜尋（12/22）：不管大小寫、全形半形、空白、有沒有打連字號（Ｒ２０２６１１０６０００１ → R20261106-0001）。
 */
export function receiptKeyword(q: string): string | null {
  const t = normalizeKeyword(q).toUpperCase()
  if (!/^[RF]\d+$/.test(t)) return null
  // 開頭字母＋8 碼日期，後面是流水號，中間有連字號
  return t.length > 9 ? `${t.slice(0, 9)}-${t.slice(9)}` : t
}

/** 綠界的付款方式代碼 → 畫面上的字（PaymentType，例如 Credit_CreditCard）；還沒付款或沒記到是 null */
export function paymentMethodText(type: string | null | undefined): string | null {
  if (!type) return null
  if (type.startsWith('Credit')) return '信用卡'
  if (type.startsWith('WebATM')) return '網路 ATM'
  if (type.startsWith('ATM')) return 'ATM 轉帳'
  if (type.startsWith('CVS')) return '超商代碼'
  if (type.startsWith('BARCODE')) return '超商條碼'
  return type
}

/** 一段日期（含頭含尾，YYYY-MM-DD）跟期間有沒有重疊；期間是 null（全部）一律算。公告的顯示期間用 */
export function periodOverlaps(p: Period | null, start: string, end: string): boolean {
  if (!p) return true
  const { firstDate, endDate } = periodDates(p)
  return start < endDate && end >= firstDate
}

/** 一個時間點（ISO）落不落在期間裡（台北時間）；期間是 null（全部）一律算 */
export function inPeriod(p: Period | null, iso: string): boolean {
  if (!p) return true
  const { from, to } = periodRange(p)
  const t = Date.parse(iso)
  return t >= Date.parse(from) && t < Date.parse(to)
}
