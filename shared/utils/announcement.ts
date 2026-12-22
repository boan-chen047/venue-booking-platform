// 公告（D5）的規則：畫面和後端共用，資料庫函式（migration 025、026）會再檢查一次。
// 顯示期間用台灣時間，12/22 起精確到分（使用者決定）：
//   開始：那一分鐘出現（沒填時間是 00:00）
//   結束：最後顯示到哪一分鐘，含那一分鐘（沒填時間是 23:59，就是結束日整天都還在，跟原本一樣）
//   存進資料庫的 ends_at 是消失的那一刻＝結束時間再加 1 分鐘
import { todayTaipei } from './slot'

/** 內容最多幾字（資料庫也擋 100）；跑馬燈一行建議 30 字以內，畫面只提醒 */
export const ANNOUNCEMENT_MAX_TITLE = 100
export const ANNOUNCEMENT_SUGGESTED_TITLE = 30
/** 備註（只有後台看得到）最多幾字 */
export const ANNOUNCEMENT_MAX_NOTE = 500

export interface AnnouncementForm {
  title: string
  note: string
  start_date: string
  /** HH:MM */
  start_time: string
  end_date: string
  /** HH:MM，最後顯示到這一分鐘 */
  end_time: string
}

export type AnnouncementField = 'title' | 'note' | 'start_date' | 'start_time' | 'end_date' | 'end_time'

/** 沒填時間時用的：開始 00:00、結束 23:59（整天） */
export const ANNOUNCEMENT_DAY_START = '00:00'
export const ANNOUNCEMENT_DAY_END = '23:59'

/** YYYY-MM-DD；日期欄位的年份可以打到 6 位數（202612-01-01），那種算不出時間 */
const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d)
const isTime = (t: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t)

/** 表單哪裡不對：回第一個錯的欄位和要顯示的話，都對回 null（D5：結束日必填、不能早於開始日） */
export function announcementFormError(f: AnnouncementForm): { field: AnnouncementField, message: string } | null {
  const title = f.title.trim()
  if (!title) return { field: 'title', message: '請填內容' }
  if (title.length > ANNOUNCEMENT_MAX_TITLE) return { field: 'title', message: `內容最多 ${ANNOUNCEMENT_MAX_TITLE} 字` }
  if (f.note.trim().length > ANNOUNCEMENT_MAX_NOTE) return { field: 'note', message: `備註最多 ${ANNOUNCEMENT_MAX_NOTE} 字` }
  if (!f.start_date) return { field: 'start_date', message: '請填開始日' }
  if (!isDate(f.start_date)) return { field: 'start_date', message: '開始日的年份要是 4 位數' }
  if (!isTime(f.start_time)) return { field: 'start_time', message: '請填開始時間' }
  if (!f.end_date) return { field: 'end_date', message: '請填結束日' }
  if (!isDate(f.end_date)) return { field: 'end_date', message: '結束日的年份要是 4 位數' }
  if (!isTime(f.end_time)) return { field: 'end_time', message: '請填結束時間' }
  // YYYY-MM-DD、HH:MM 都可以直接比大小
  if (f.end_date < f.start_date) return { field: 'end_date', message: '結束日不能早於開始日' }
  if (f.end_date === f.start_date && f.end_time < f.start_time) return { field: 'end_time', message: '結束時間不能早於開始時間' }
  return null
}

const MINUTE_MS = 60e3
/** 台灣的日期＋時間 → 那一刻的毫秒 */
const taipeiMs = (date: string, time: string) => Date.parse(`${date}T${time}:00+08:00`)
/** 毫秒 → 台灣的 HH:MM */
const taipeiTime = (ms: number) => new Date(ms + 8 * 3600e3).toISOString().slice(11, 16)

/** 表單 → 存進資料庫的開始、結束（ISO）。結束是消失的那一刻：最後顯示的那一分鐘再加 1 分鐘 */
export function announcementRange(f: Pick<AnnouncementForm, 'start_date' | 'start_time' | 'end_date' | 'end_time'>): { starts_at: string, ends_at: string } {
  return {
    starts_at: new Date(taipeiMs(f.start_date, f.start_time)).toISOString(),
    ends_at: new Date(taipeiMs(f.end_date, f.end_time) + MINUTE_MS).toISOString(),
  }
}

/** 存的時間 → 表單的開始、結束（台灣日期和時間）。結束是最後顯示的那一分鐘：隔天 00:00 消失就是前一天 23:59 */
export function announcementTimes(startsAt: string, endsAt: string): Pick<AnnouncementForm, 'start_date' | 'start_time' | 'end_date' | 'end_time'> {
  const start = Date.parse(startsAt)
  const last = Date.parse(endsAt) - MINUTE_MS
  return {
    start_date: todayTaipei(new Date(start)),
    start_time: taipeiTime(start),
    end_date: todayTaipei(new Date(last)),
    end_time: taipeiTime(last),
  }
}

export type AnnouncementState = 'showing' | 'upcoming' | 'ended'

/** 顯示中、還沒開始、已結束：開始那一刻算顯示中，結束那一刻算已結束 */
export function announcementState(startsAt: string, endsAt: string, now: number = Date.now()): AnnouncementState {
  if (Date.parse(endsAt) <= now) return 'ended'
  return Date.parse(startsAt) > now ? 'upcoming' : 'showing'
}
