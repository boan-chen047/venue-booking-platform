import { describe, expect, it } from 'vitest'
import {
  ANNOUNCEMENT_MAX_NOTE,
  ANNOUNCEMENT_MAX_TITLE,
  announcementFormError,
  announcementRange,
  announcementState,
  announcementTimes,
  type AnnouncementForm,
} from '#shared/utils/announcement'

// 規則來源：D5 R1（顯示期間照台灣日期：11/10～11/12 → 11/10 00:00 出現、11/12 23:59 還在、11/13 00:00 消失）、
// D5-Q1（結束日必填、不能早於開始日）。後台表單和 API 共用這一套，資料庫函式（migration 025、026）會再檢查一次。
// 12/22 起精確到分：結束是「最後顯示的那一分鐘」，存進資料庫是再加 1 分鐘（消失的那一刻）。

const form = (f: Partial<AnnouncementForm> = {}): AnnouncementForm =>
  ({ title: '球場整修', note: '', start_date: '2026-11-10', start_time: '00:00', end_date: '2026-11-12', end_time: '23:59', ...f })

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
    ['同一天、結束時間早於開始時間', { end_date: '2026-11-10', start_time: '09:30', end_time: '09:29' }, 'end_time', '結束時間不能早於開始時間'],
    ['開始時間格式不對', { start_time: '9:30' }, 'start_time', '請填開始時間'],
    ['結束時間沒填', { end_time: '' }, 'end_time', '請填結束時間'],
    ['24:00 不算', { end_time: '24:00' }, 'end_time', '請填結束時間'],
  ])('%s', (_name, f, field, message) => {
    expect(announcementFormError(form(f))).toEqual({ field, message })
  })

  it('剛好 100 字、前後空白不算字數', () => {
    expect(announcementFormError(form({ title: ` ${'字'.repeat(ANNOUNCEMENT_MAX_TITLE)} ` }))).toBeNull()
  })

  it('同時好幾個錯：先報內容', () => {
    expect(announcementFormError(form({ title: '', end_date: '' }))?.field).toBe('title')
  })

  // 12/22 重新檢查時找到：瀏覽器的日期欄位可以打到 6 位數的年份，算不出時間，整個表單會壞掉
  it('年份不是 4 位數：擋下來，指出是哪一天', () => {
    expect(announcementFormError(form({ start_date: '202612-01-01' }))).toEqual({ field: 'start_date', message: '開始日的年份要是 4 位數' })
    expect(announcementFormError(form({ end_date: '202612-01-01' }))).toEqual({ field: 'end_date', message: '結束日的年份要是 4 位數' })
  })
})

describe('announcementTimes 存的時間 → 表單的台灣日期和時間', () => {
  it('結束是最後顯示的那一分鐘：11/13 00:00（台灣）消失 → 11/12 23:59', () => {
    expect(announcementTimes('2026-11-09T16:00:00.000Z', '2026-11-12T16:00:00.000Z'))
      .toEqual({ start_date: '2026-11-10', start_time: '00:00', end_date: '2026-11-12', end_time: '23:59' })
  })

  it('台灣凌晨（UTC 還是前一天）照台灣日期', () => {
    expect(announcementTimes('2026-11-09T16:30:00.000Z', '2026-11-12T15:59:00.000Z'))
      .toEqual({ start_date: '2026-11-10', start_time: '00:30', end_date: '2026-11-12', end_time: '23:58' })
  })

  it('舊公告的結束時間不在 00:00：照原本的時間', () => {
    expect(announcementTimes('2026-11-26T04:37:00.000Z', '2026-12-12T04:37:00.000Z'))
      .toEqual({ start_date: '2026-11-26', start_time: '12:37', end_date: '2026-12-12', end_time: '12:36' })
  })
})

describe('announcementRange 表單 → 存進資料庫的時間', () => {
  it('預設 00:00～23:59：開始日 00:00 出現、結束日隔天 00:00 消失（跟原本只填日期一樣）', () => {
    expect(announcementRange(form())).toEqual({ starts_at: '2026-11-09T16:00:00.000Z', ends_at: '2026-11-12T16:00:00.000Z' })
  })

  it('到分：09:15 出現，18:30 那一分鐘還在、18:31 消失', () => {
    expect(announcementRange(form({ start_time: '09:15', end_date: '2026-11-10', end_time: '18:30' })))
      .toEqual({ starts_at: '2026-11-10T01:15:00.000Z', ends_at: '2026-11-10T10:31:00.000Z' })
  })

  it('換過去再換回來不變', () => {
    const f = form({ start_time: '09:15', end_time: '18:30' })
    const r = announcementRange(f)
    expect(announcementTimes(r.starts_at, r.ends_at)).toEqual({ start_date: f.start_date, start_time: f.start_time, end_date: f.end_date, end_time: f.end_time })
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
