// 後台「年、月、日分開查」（第 10 週《情境與畫面確認》畫面六，12/10 需求方確認付款記錄、退款記錄都用這一套）。
//   年一定要有；月、日可以不填：只填年看整年、填到月看整個月、三個都填看那一天。
//   大的沒填，小的不能填：沒填月，日不算數。
//   網址上沒帶年（第一次打開）＝這個月。
// 收據編號查詢不管年月日（免得日期填錯找不到），判斷在 isReceiptQuery。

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

/** 「2026 年」「2026 年 11 月」「2026 年 11 月 6 日」 */
export function periodText(p: Period): string {
  return `${p.year} 年${p.month ? ` ${Number(p.month)} 月` : ''}${p.day ? ` ${Number(p.day)} 日` : ''}`
}

/** 打的是收據編號：付款收據 R、退款收據 F 開頭接數字（R20261106-0001、F20261106-0001，打一部分也算） */
export function isReceiptQuery(q: string): boolean {
  return /^[RFrf]\d[\d-]*$/.test(q.trim())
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
