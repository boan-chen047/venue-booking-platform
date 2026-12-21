import { describe, expect, it } from 'vitest'
import {
  ANNOUNCEMENT_MAX_NOTE,
  ANNOUNCEMENT_MAX_TITLE,
  announcementDates,
  announcementFormError,
  announcementState,
  type AnnouncementForm,
} from '#shared/utils/announcement'

// 規則來源：D5 R1（顯示期間照台灣日期：11/10～11/12 → 11/10 00:00 出現、11/12 23:59 還在、11/13 00:00 消失）、
// D5-Q1（結束日必填、不能早於開始日）。後台表單和 API 共用這一套，資料庫函式（migration 025）會再檢查一次。

const form = (f: Partial<AnnouncementForm> = {}): AnnouncementForm =>
  ({ title: '球場整修', note: '', start_date: '2026-11-10', end_date: '2026-11-12', ...f })

describe('announcementFormError 表單哪裡不對', () => {
  it('都對：null；開始日、結束日同一天也可以', () => {
    expect(announcementFormError(form())).toBeNull()
    expect(announcementFormError(form({ end_date: '2026-11-10' }))).toBeNull()
  })

  it.each<[string, Partial<AnnouncementForm>, string, string]>([
    ['內容空白', { title: '   ' }, 'title', '請填內容'],
    ['內容太長', { title: '字'.repeat(ANNOUNCEMENT_MAX_TITLE + 1) }, 'title', `內容最多 ${ANNOUNCEMENT_MAX_TITLE} 字`],
    ['備註太長', { note: '字'.repeat(ANNOUNCEMENT_MAX_NOTE + 1) }, 'note', `備註最多 ${ANNOUNCEMENT_MAX_NOTE} 字`],
    ['沒填開始日', { start_date: '' }, 'start_date', '請填開始日'],
    ['沒填結束日（D5-Q1）', { end_date: '' }, 'end_date', '請填結束日'],
    ['結束日早於開始日', { start_date: '2026-11-12', end_date: '2026-11-10' }, 'end_date', '結束日不能早於開始日'],
    ['跨年也照日期比', { start_date: '2026-12-31', end_date: '2026-01-01' }, 'end_date', '結束日不能早於開始日'],
  ])('%s', (_name, f, field, message) => {
    expect(announcementFormError(form(f))).toEqual({ field, message })
  })

  it('剛好 100 字、前後空白不算字數', () => {
    expect(announcementFormError(form({ title: ` ${'字'.repeat(ANNOUNCEMENT_MAX_TITLE)} ` }))).toBeNull()
  })

  it('同時好幾個錯：先報內容', () => {
    expect(announcementFormError(form({ title: '', end_date: '' }))?.field).toBe('title')
  })
})

describe('announcementDates 存的時間 → 表單的台灣日期', () => {
  it('結束日是最後一個還顯示的日期：11/13 00:00（台灣）結束 → 11/12', () => {
    expect(announcementDates('2026-11-09T16:00:00.000Z', '2026-11-12T16:00:00.000Z')).toEqual({ start_date: '2026-11-10', end_date: '2026-11-12' })
  })

  it('台灣凌晨（UTC 還是前一天）照台灣日期', () => {
    expect(announcementDates('2026-11-09T16:30:00.000Z', '2026-11-12T15:59:00.000Z')).toEqual({ start_date: '2026-11-10', end_date: '2026-11-12' })
  })

  it('舊公告的結束時間不在 00:00：結束那天還有顯示，就是那天', () => {
    expect(announcementDates('2026-11-26T04:37:00.000Z', '2026-12-12T04:37:00.000Z')).toEqual({ start_date: '2026-11-26', end_date: '2026-12-12' })
  })
})

describe('announcementState 顯示中、還沒開始、已結束', () => {
  const starts = '2026-11-09T16:00:00.000Z' // 台灣 11/10 00:00
  const ends = '2026-11-12T16:00:00.000Z' // 台灣 11/13 00:00
  const at = (iso: string) => Date.parse(iso)

  it.each([
    ['2026-11-09T23:59:59+08:00', 'upcoming'], // 11/09 看不到
    ['2026-11-10T00:00:00+08:00', 'showing'], // 11/10 00:00 出現
    ['2026-11-12T23:59:59+08:00', 'showing'], // 11/12 23:59 還在
    ['2026-11-13T00:00:00+08:00', 'ended'], // 11/13 00:00 消失
  ])('%s → %s', (t, state) => {
    expect(announcementState(starts, ends, at(t))).toBe(state)
  })
})
