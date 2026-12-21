import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { adminFail, isCalendarDate, textField } from '../../server/utils/adminActions'
import { readAnnouncementForm } from '../../server/utils/announcementInput'

// 後台公告 API 的請求內容（server/utils/announcementInput.ts）：發布、修改共用。
// 不對就是 400 VALIDATION_FAILED，field 是第一個錯的欄位（畫面照它顯示原因）。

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

describe('readAnnouncementForm', () => {
  it('四個欄位都對：原樣回傳（去空白在資料庫做）', async () => {
    await expect(read({ ...ok, title: ' 球場整修 ' })).resolves.toEqual({ ...ok, title: ' 球場整修 ' })
  })

  it('備註沒帶：當成空的', async () => {
    const { note: _note, ...rest } = ok
    await expect(read(rest)).resolves.toEqual({ ...rest, note: '' })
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
  ])('%s → 400，field 是 %s', async (_name, change, field) => {
    await expect(read({ ...ok, ...change })).rejects.toMatchObject({ statusCode: 400, data: { code: 'VALIDATION_FAILED', field } })
  })

  it('沒有請求內容：先報內容', async () => {
    await expect(read(null)).rejects.toMatchObject({ data: { field: 'title' } })
  })
})
