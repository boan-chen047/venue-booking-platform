import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { adminFail, isCalendarDate, textField } from '../../../../server/utils/adminActions'
import { readAnnouncementForm } from '../../../../server/utils/announcementInput'

// 後台公告 API 的請求內容（server/utils/announcementInput.ts）：發布、修改共用。
// 不對就是 400 VALIDATION_FAILED，field 是第一個錯的欄位（畫面照它顯示原因）。
// 12/22 起有時間（到分，選填）：沒帶開始是 00:00、結束是 23:59（整天），也回傳要存進資料庫的開始、結束時間。

let body: unknown
beforeEach(() => {
  vi.stubGlobal('readBody', async () => body)
  vi.stubGlobal('textField', textField)
  vi.stubGlobal('isCalendarDate', isCalendarDate)
  vi.stubGlobal('adminFail', adminFail)
  vi.stubGlobal('createError', (o: { statusCode: number, data: unknown }) => Object.assign(new Error('fail'), o))
})
afterEach(() => vi.unstubAllGlobals())

const read = (b: unknown) => {
  body = b
  return readAnnouncementForm({} as never)
}
const ok = { title: '球場整修', note: '整修三天', start_date: '2026-11-10', end_date: '2026-11-12' }
/** 沒帶時間：整天（11/10 00:00 出現、11/13 00:00 消失） */
const wholeDays = { start_time: '00:00', end_time: '23:59', starts_at: '2026-11-09T16:00:00.000Z', ends_at: '2026-11-12T16:00:00.000Z' }

describe('readAnnouncementForm', () => {
  it('都對：原樣回傳（去空白在資料庫做），沒帶時間就是整天', async () => {
    await expect(read({ ...ok, title: ' 球場整修 ' })).resolves.toEqual({ ...ok, title: ' 球場整修 ', ...wholeDays })
  })

  it('帶了時間：到分，結束那一分鐘還在', async () => {
    await expect(read({ ...ok, start_time: '09:15', end_time: '18:30' })).resolves.toMatchObject({
      start_time: '09:15', end_time: '18:30', starts_at: '2026-11-10T01:15:00.000Z', ends_at: '2026-11-12T10:31:00.000Z',
    })
  })

  it('備註沒帶：當成空的', async () => {
    const { note: _note, ...rest } = ok
    await expect(read(rest)).resolves.toEqual({ ...rest, note: '', ...wholeDays })
  })

  it.each<[string, Record<string, unknown>, string]>([
    ['沒填結束日', { end_date: '' }, 'end_date'],
    ['結束日沒帶', { end_date: undefined }, 'end_date'],
    ['結束日早於開始日', { start_date: '2026-11-12', end_date: '2026-11-10' }, 'end_date'],
    ['不存在的日期', { end_date: '2026-02-30' }, 'end_date'],
    ['日期格式不對', { start_date: '11/10' }, 'start_date'],
    ['內容空白', { title: '  ' }, 'title'],
    ['內容不是文字', { title: 123 }, 'title'],
    ['內容是 null', { title: null }, 'title'],
    ['備註太長', { note: '字'.repeat(501) }, 'note'],
    ['時間格式不對', { start_time: '9點' }, 'start_time'],
    ['同一天，結束時間早於開始時間', { end_date: '2026-11-10', start_time: '10:00', end_time: '09:59' }, 'end_time'],
  ])('%s → 400，field 是 %s', async (_name, change, field) => {
    await expect(read({ ...ok, ...change })).rejects.toMatchObject({ statusCode: 400, data: { code: 'VALIDATION_FAILED', field } })
  })

  it('沒有請求內容：先報內容', async () => {
    await expect(read(null)).rejects.toMatchObject({ data: { field: 'title' } })
  })
})
