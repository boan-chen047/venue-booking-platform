// 公告（D5）的規則：畫面和後端共用，資料庫函式（migration 025）會再檢查一次。
// 顯示期間用台灣日期：開始日 00:00 出現，結束日 23:59 還在，隔天 00:00 消失。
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
  end_date: string
}

export type AnnouncementField = 'title' | 'note' | 'start_date' | 'end_date'

/** 表單哪裡不對：回第一個錯的欄位和要顯示的話，都對回 null（D5：結束日必填、不能早於開始日） */
export function announcementFormError(f: AnnouncementForm): { field: AnnouncementField, message: string } | null {
  const title = f.title.trim()
  if (!title) return { field: 'title', message: '請填內容' }
  if (title.length > ANNOUNCEMENT_MAX_TITLE) return { field: 'title', message: `內容最多 ${ANNOUNCEMENT_MAX_TITLE} 字` }
  if (f.note.trim().length > ANNOUNCEMENT_MAX_NOTE) return { field: 'note', message: `備註最多 ${ANNOUNCEMENT_MAX_NOTE} 字` }
  if (!f.start_date) return { field: 'start_date', message: '請填開始日' }
  if (!f.end_date) return { field: 'end_date', message: '請填結束日' }
  // YYYY-MM-DD 可以直接比大小
  if (f.end_date < f.start_date) return { field: 'end_date', message: '結束日不能早於開始日' }
  return null
}

/** 存的時間 → 表單的開始日、結束日（台灣日期）。結束日是最後一個還顯示的日期：隔天 00:00 結束就是前一天 */
export function announcementDates(startsAt: string, endsAt: string): { start_date: string, end_date: string } {
  return {
    start_date: todayTaipei(new Date(startsAt)),
    end_date: todayTaipei(new Date(Date.parse(endsAt) - 1)),
  }
}

export type AnnouncementState = 'showing' | 'upcoming' | 'ended'

/** 顯示中、還沒開始、已結束：開始那一刻算顯示中，結束那一刻算已結束 */
export function announcementState(startsAt: string, endsAt: string, now: number = Date.now()): AnnouncementState {
  if (Date.parse(endsAt) <= now) return 'ended'
  return Date.parse(startsAt) > now ? 'upcoming' : 'showing'
}
