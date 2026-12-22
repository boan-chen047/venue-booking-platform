// 資料備份（E4，02「資料備份」、04 循序圖 6）。
//   每日備份：前一天新增或有變動的預約、付款、退款，存成一個 CSV，上傳到 Google Drive 那天的年／月資料夾
//   月報表：每月 1 日產生上個月的，算法跟後台「報表」同一套（server/utils/report.ts）
//   刪舊檔：每月 1 日刪掉超過 5 年的備份檔（E4-Q3）
// 每日和每月各寫各的一筆備份紀錄（drive_exports）、各記各的成功或失敗：當天的每日備份失敗，月報表照樣產生（11/13 決定）。
// 重新備份（後台「排程紀錄」）走同一段，覆蓋同一天的檔案和紀錄。
//
// 備份檔裡：銀行帳號只放遮罩後的；顧客只放會員編號和收據上的姓名，不放電話（E4-Q2）。
// 測試資料分開（12/10，migration 022）：BDD 在正式資料庫上跑，
//   正式環境只備份一般會員的資料、紀錄寫 is_test = false；開發模式（BDD）只備份測試帳號的、紀錄寫 is_test = true，
//   兩邊不會互相蓋掉。
import { toCsv, type CsvCell } from '#shared/utils/csv'
import { todayTaipei } from '#shared/utils/slot'
import { DriveError, useDrive, type BackupKind } from './drive'

/** 開發模式（BDD）只備份測試帳號的資料、紀錄記成測試的；正式環境反過來 */
const IS_TEST = import.meta.dev
const KEEP_YEARS = 5

const BOOKING_STATUS: Record<string, string> = {
  pending: '待付款', payment_confirming: '付款確認中', paid: '已付款', cancelling: '取消中',
  cancelled: '已取消', expired: '已失效', refund_pending: '待退款',
}
const PAYMENT_STATUS: Record<string, string> = { pending: '待付款', paid: '已付款', failed: '付款失敗', refunded: '已全額退款' }
const REFUND_STATUS: Record<string, string> = { processing: '處理中', confirming: '確認中', succeeded: '退款成功', failed: '退款失敗' }

const HEADER = ['類別', '編號', '預約編號', '會員編號', '收據上的姓名', '場地', '場次日期', '時段', '金額', '狀態', '收據編號', '綠界訂單編號', '退款銀行', '退款帳號（遮罩）', '建立時間', '最後更新時間']

/** 台北時間 YYYY-MM-DD HH:mm */
function taipeiText(t: string | null): string {
  return t ? new Date(Date.parse(t) + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : ''
}
const slotText = (start: number, hours: number) => `${start}:00–${start + hours}:00`

/** 某一天新增或有變動的：建立時間或最後更新時間落在那天（台北時間） */
function touchedOn(date: string): string {
  const from = new Date(dayRange(date).from).toISOString()
  const to = new Date(dayRange(date).to).toISOString()
  // 時間裡有「.」「:」，PostgREST 的 or() 要用雙引號包起來
  return `and(created_at.gte."${from}",created_at.lt."${to}"),and(updated_at.gte."${from}",updated_at.lt."${to}")`
}

/** 每日備份的內容：回傳 CSV 和筆數 */
export async function dailyCsv(date: string): Promise<{ csv: string, rows: number }> {
  const db = useDb()
  const touched = touchedOn(date)
  const BOOKING = 'user_id, date, start_hour, hours, venue:venues(name), user:users!inner(is_test)'
  // 一天有變動的可能超過 1000 筆，要全部讀完，不然備份會少資料、紀錄卻是「成功」（12/22 專案檢查）
  const [bookings, payments, refunds, banks] = await Promise.all([
    fetchAll('backup.daily.bookings', (a, b) => db.from('bookings').select('id, user_id, date, start_hour, hours, amount, status, created_at, updated_at, venue:venues(name), user:users!inner(is_test)')
      .or(touched).eq('user.is_test', IS_TEST).order('id').range(a, b)),
    fetchAll('backup.daily.payments', (a, b) => db.from('payments').select(`id, booking_id, amount, received_amount, status, receipt_no, receipt_customer_name, merchant_trade_no, created_at, updated_at, booking:bookings!inner(${BOOKING})`)
      .or(touched).eq('booking.user.is_test', IS_TEST).order('id').range(a, b)),
    fetchAll('backup.daily.refunds', (a, b) => db.from('refunds').select(`id, booking_id, amount, status, refund_receipt_no, receipt_customer_name, bank_code, account_masked, created_at, updated_at, booking:bookings!inner(${BOOKING})`)
      .or(touched).eq('booking.user.is_test', IS_TEST).order('id').range(a, b)),
    db.from('banks').select('code, name'),
  ])
  if (banks.error) dbError('backup.daily.banks', banks.error)
  const bankName = new Map((banks.data ?? []).map(b => [b.code, b.name]))

  const rows: CsvCell[][] = [
    ...bookings.map(b => ['預約', b.id, b.id, b.user_id, '', b.venue?.name ?? '', b.date, slotText(b.start_hour, b.hours), b.amount,
      BOOKING_STATUS[b.status] ?? b.status, '', '', '', '', taipeiText(b.created_at), taipeiText(b.updated_at)]),
    // 金額不符的寫綠界實際收到的
    ...payments.map(p => ['付款', p.id, p.booking_id, p.booking.user_id, p.receipt_customer_name, p.booking.venue?.name ?? '', p.booking.date,
      slotText(p.booking.start_hour, p.booking.hours), p.received_amount ?? p.amount, PAYMENT_STATUS[p.status] ?? p.status, p.receipt_no, p.merchant_trade_no,
      '', '', taipeiText(p.created_at), taipeiText(p.updated_at)]),
    ...refunds.map(r => ['退款', r.id, r.booking_id, r.booking.user_id, r.receipt_customer_name, r.booking.venue?.name ?? '', r.booking.date,
      slotText(r.booking.start_hour, r.booking.hours), r.amount, REFUND_STATUS[r.status] ?? r.status, r.refund_receipt_no, '',
      bankName.get(r.bank_code) ?? r.bank_code, r.account_masked, taipeiText(r.created_at), taipeiText(r.updated_at)]),
  ]
  return { csv: toCsv([HEADER, ...rows]), rows: rows.length }
}

/** 月報表的內容：跟後台「報表」選那個月一樣 */
export async function monthlyCsv(month: string): Promise<{ csv: string, rows: number }> {
  const r = await buildReport('month', month)
  const csv = toCsv([
    ['月份', month],
    ['已收款', r.received],
    ['已退款', r.refunded],
    ['退款處理中', r.refunding],
    ['實收淨額', r.net],
    [],
    ['場地', '已付款時數', '開放時數', '使用率（%）'],
    ...r.venues.map(v => [v.name, v.paid_hours, v.open_hours, v.usage_pct]),
  ])
  return { csv, rows: r.venues.length }
}

export interface BackupResult {
  kind: BackupKind
  period: string
  status: 'success' | 'failed'
  error: string | null
}

/** 做一次備份（每日或月報表），寫備份紀錄；同一個 kind＋period 再做一次就覆蓋檔案和紀錄 */
export async function runBackup(kind: BackupKind, period: string): Promise<BackupResult> {
  const db = useDb()
  const name = kind === 'daily' ? `${period}.csv` : `月報表_${period}.csv`
  let record: { file_name: string, drive_file_id: string | null, row_count: number | null, status: 'success' | 'failed', error: string | null }
  try {
    const { csv, rows } = kind === 'daily' ? await dailyCsv(period) : await monthlyCsv(period)
    const id = await useDrive().save({ kind, period, name, csv })
    record = { file_name: name, drive_file_id: id, row_count: rows, status: 'success', error: null }
  }
  catch (e) {
    // 看得懂的原因直接記；程式或資料庫的錯誤不把細節寫進後台，記在 Vercel 的紀錄
    if (!(e instanceof DriveError)) console.error(`[backup] ${kind} ${period}`, e)
    record = { file_name: name, drive_file_id: null, row_count: null, status: 'failed', error: e instanceof DriveError ? e.message : '備份時發生錯誤，請稍後重新備份' }
  }
  const { error } = await db.from('drive_exports')
    .upsert({ period_type: kind, period, is_test: IS_TEST, ...record, updated_at: new Date().toISOString() }, { onConflict: 'period_type,period,is_test' })
  if (error) dbError('backup.record', error)
  return { kind, period, status: record.status, error: record.error }
}

/** 前一天（YYYY-MM-DD） */
function previousDate(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) - 24 * 3600e3).toISOString().slice(0, 10)
}

/** 上個月（YYYY-MM） */
export function previousMonth(date: string): string {
  const [y, m] = date.split('-').map(Number) as [number, number]
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/** 開發模式給 BDD 用的（正式環境一律照日期判斷）：只做每日（daily）或只做每月 1 日的工作（monthly）；date 是每日備份要備份哪一天 */
export interface BackupTestOptions {
  which?: 'daily' | 'monthly'
  date?: string
}

export interface ScheduledBackupOptions extends BackupTestOptions {
  /** 補做：已經備份成功的跳過，沒有紀錄或失敗的才做（00:00 那次漏跑時用，第 29 支 migration） */
  catchUp?: boolean
}

/** 這一份是不是已經備份成功 */
async function isBackedUp(kind: BackupKind, period: string): Promise<boolean> {
  const { data, error } = await useDb().from('drive_exports').select('id')
    .eq('period_type', kind).eq('period', period).eq('is_test', IS_TEST).eq('status', 'success').maybeSingle()
  if (error) dbError('backup.isBackedUp', error)
  return data !== null
}

/** 排程每天 00:00 呼叫：備份前一天；每月 1 日另外產生上個月的月報表、刪掉超過 5 年的備份檔。之後同一天再呼叫幾次補做（catchUp） */
export async function runScheduledBackup({ which, date, catchUp = false }: ScheduledBackupOptions = {}): Promise<{ results: BackupResult[], purged: number | null }> {
  const today = todayTaipei()
  const results: BackupResult[] = []
  let purged: number | null = null
  const needed = async (kind: BackupKind, period: string) => !catchUp || !(await isBackedUp(kind, period))
  const day = date ?? previousDate(today)
  const month = previousMonth(today)
  if (which !== 'monthly' && await needed('daily', day)) results.push(await runBackup('daily', day))
  if ((which === 'monthly' || (!which && today.endsWith('-01'))) && await needed('monthly', month)) {
    results.push(await runBackup('monthly', month))
    // 刪舊檔失敗不影響月報表的紀錄（下個月會再刪一次），只記在 Vercel 的紀錄
    const cutoff = `${Number(today.slice(0, 4)) - KEEP_YEARS}${today.slice(4)}`
    purged = await useDrive().purgeBefore(cutoff).catch((e) => {
      console.error('[backup] purge', e)
      return null
    })
  }
  return { results, purged }
}
