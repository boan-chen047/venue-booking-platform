import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  adminFail,
  callAdminFunction,
  checkVenueRange,
  idParam,
  intField,
  isCalendarDate,
  textField,
} from '../../../../server/utils/adminActions'
import { customerLabel } from '../../../../server/utils/adminQuery'

// 後台會改資料的 API 共用的檢查（server/utils/adminActions.ts）：
// 欄位格式、範圍、日期、網址編號，以及資料庫函式錯誤 → HTTP 狀態碼。

type FakeEvent = Parameters<typeof idParam>[0]

function expectFail(fn: () => unknown, statusCode: number, data: Record<string, unknown>) {
  expect(fn).toThrow(expect.objectContaining({ statusCode, statusMessage: data.code, data }))
}

beforeEach(() => {
  vi.stubGlobal('createError', (options: object) => Object.assign(new Error('HTTP_ERROR'), options))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('adminFail 錯誤代碼 → HTTP 狀態碼', () => {
  it.each([
    ['FORBIDDEN', 403],
    ['NOT_FOUND', 404],
    ['VALIDATION_FAILED', 400],
    ['BOOKING_CONFLICT', 409],
    ['CLOSURE_OVERLAP', 409],
    ['CLOSURE_STARTED', 409],
    ['SLOT_BUSY', 409],
    ['PHOTO_TYPE', 400],
    ['PHOTO_SIZE', 400],
    ['PHOTO_LIMIT', 409],
    ['INVALID_STATE', 409],
    ['CANNOT_SUSPEND_ADMIN', 409],
  ])('%s → %i', (code, status) => {
    expectFail(() => adminFail(code), status, { code })
  })

  it('沒列在表上的代碼 → 400', () => {
    expectFail(() => adminFail('SOMETHING_ELSE'), 400, { code: 'SOMETHING_ELSE' })
  })

  it('額外資料放進 data，代碼一起帶', () => {
    expectFail(() => adminFail('VALIDATION_FAILED', { field: 'capacity' }), 400, { code: 'VALIDATION_FAILED', field: 'capacity' })
  })
})

describe('intField 整數欄位', () => {
  it('沒帶：undefined（用預設值）', () => {
    expect(intField({}, 'capacity')).toBeUndefined()
  })

  it.each([
    [12, 12],
    [0, 0],
    [-5, -5],
    ['12', 12],
    [' 12 ', 12],
    ['00012', 12],
    ['-7', -7],
    [1e3, 1000],
    [2147483647, 2147483647],
    [-2147483648, -2147483648],
    ['2147483647', 2147483647],
    ['-2147483648', -2147483648],
  ])('%j → %i', (value, expected) => {
    expect(intField({ capacity: value }, 'capacity')).toBe(expected)
  })

  it.each([
    ['小數', 1.5],
    ['小數文字', '1.5'],
    ['null', null],
    ['空字串', ''],
    ['只有空白', '  '],
    ['布林', true],
    ['陣列', [1]],
    ['物件', { n: 1 }],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['超過 int 上限', 2147483648],
    ['低於 int 下限', -2147483649],
    ['文字超過 int 上限', '2147483648'],
    ['10 位數但超出範圍', '9999999999'],
    ['11 位數', '12345678901'],
    ['科學記號文字', '1e3'],
    ['十六進位文字', '0x10'],
    ['全形數字', '１２'],
    ['數字後面有字', '12abc'],
    ['加號', '+12'],
  ])('%s：400，帶欄位名', (_label, value) => {
    expectFail(() => intField({ price_per_hour: value }, 'price_per_hour'), 400, { code: 'VALIDATION_FAILED', field: 'price_per_hour' })
  })
})

describe('checkVenueRange 場地數字範圍', () => {
  it.each([
    ['capacity', 1, 999, 'capacity'],
    ['price_per_hour', 1, 100000, 'price_per_hour'],
    ['open_hour', 0, 23, 'hours'],
    ['close_hour', 1, 24, 'hours'],
  ])('%s：%i～%i 可以，超出一個就 400（欄位 %s）', (key, min, max, field) => {
    expect(() => checkVenueRange(key, min)).not.toThrow()
    expect(() => checkVenueRange(key, max)).not.toThrow()
    expectFail(() => checkVenueRange(key, min - 1), 400, { code: 'VALIDATION_FAILED', field })
    expectFail(() => checkVenueRange(key, max + 1), 400, { code: 'VALIDATION_FAILED', field })
  })

  it('沒帶的欄位不檢查', () => {
    expect(() => checkVenueRange('capacity', undefined)).not.toThrow()
  })

  it('沒有範圍規則的欄位不檢查', () => {
    expect(() => checkVenueRange('name', -1)).not.toThrow()
  })
})

describe('isCalendarDate 真的存在的日期', () => {
  it.each([
    '2026-12-21',
    '2028-02-29',
    '2000-01-01',
    '2999-12-31',
    '2026-01-31',
  ])('%s 可以', (value) => {
    expect(isCalendarDate(value)).toBe(true)
  })

  it.each([
    ['2 月 30 日', '2026-02-30'],
    ['平年 2 月 29 日', '2027-02-29'],
    ['4 月 31 日', '2026-04-31'],
    ['13 月', '2026-13-01'],
    ['0 月', '2026-00-10'],
    ['0 日', '2026-01-00'],
    ['2000 年以前', '1999-12-31'],
    ['3000 年以後', '3000-01-01'],
    ['月份只有一位', '2026-1-01'],
    ['斜線', '2026/12/21'],
    ['後面有空白', '2026-12-21 '],
    ['帶時間', '2026-12-21T00:00:00Z'],
    ['空字串', ''],
  ])('%s（%s）不行', (_label, value) => {
    expect(isCalendarDate(value)).toBe(false)
  })
})

describe('textField 文字欄位', () => {
  it('沒帶：undefined', () => {
    expect(textField({}, 'note')).toBeUndefined()
  })

  it('空字串可以（清空）', () => {
    expect(textField({ note: '' }, 'note')).toBe('')
  })

  it('剛好 2000 字可以，2001 字 400', () => {
    expect(textField({ note: '字'.repeat(2000) }, 'note')).toHaveLength(2000)
    expectFail(() => textField({ note: '字'.repeat(2001) }, 'note'), 400, { code: 'VALIDATION_FAILED', field: 'note' })
  })

  it('可以指定上限', () => {
    expect(textField({ name: 'abcde' }, 'name', 5)).toBe('abcde')
    expectFail(() => textField({ name: 'abcdef' }, 'name', 5), 400, { code: 'VALIDATION_FAILED', field: 'name' })
  })

  it.each([
    ['null', null],
    ['數字', 12],
    ['布林', false],
    ['陣列', ['a']],
    ['物件', { a: 1 }],
  ])('%s：400，帶欄位名', (_label, value) => {
    expectFail(() => textField({ note: value }, 'note'), 400, { code: 'VALIDATION_FAILED', field: 'note' })
  })
})

describe('idParam 網址上的編號', () => {
  function withParam(params: Record<string, string | undefined>): FakeEvent {
    vi.stubGlobal('getRouterParam', (_e: unknown, name: string) => params[name])
    return {} as FakeEvent
  }

  it.each([
    ['1', 1],
    ['42', 42],
    ['9007199254740991', 9007199254740991],
  ])('%s → %i', (value, expected) => {
    expect(idParam(withParam({ id: value }))).toBe(expected)
  })

  it('可以指定參數名稱', () => {
    expect(idParam(withParam({ photoId: '5' }), 'photoId')).toBe(5)
  })

  it.each([
    ['0', '0'],
    ['負數', '-1'],
    ['空字串', ''],
    ['沒有這個參數', undefined],
    ['文字', 'abc'],
    ['小數', '1.5'],
    ['超過安全整數', '9007199254740993'],
    ['Infinity', 'Infinity'],
  ])('%s：404', (_label, value) => {
    expectFail(() => idParam(withParam({ id: value })), 404, { code: 'NOT_FOUND' })
  })
})

describe('callAdminFunction 呼叫後台資料庫函式', () => {
  interface RpcResult { data: unknown, error: { message: string, details?: string } | null }
  interface LookupResult { data: unknown[] | null, error: { message: string } | null }

  function fakeDb(rpcResult: RpcResult, lookup: LookupResult = { data: [], error: null }) {
    const rpc = vi.fn(async (_fn: string, _args: Record<string, unknown>) => rpcResult)
    const lookupIds = vi.fn()
    const from = vi.fn((table: string) => {
      if (table !== 'bookings') throw new Error(`unexpected table ${table}`)
      return { select: () => ({ in: async (_col: string, ids: number[]) => (lookupIds(ids), lookup) }) }
    })
    const dbError = vi.fn((where: string, error: unknown) => {
      throw Object.assign(new Error('DB_ERROR'), { where, error })
    })
    vi.stubGlobal('useDb', () => ({ rpc, from }))
    vi.stubGlobal('dbError', dbError)
    vi.stubGlobal('customerLabel', customerLabel)
    return { rpc, from, lookupIds, dbError }
  }

  const conflict = (overrides: Record<string, unknown> = {}) => ({
    booking_id: 11,
    user_id: 3,
    date: '2026-12-25',
    start_hour: 18,
    hours: 2,
    status: 'paid',
    expires_at: null,
    ...overrides,
  })

  it('成功：用指定的名稱和參數呼叫，回傳函式的結果', async () => {
    const db = fakeDb({ data: { ok: true, venue_id: 9 }, error: null })
    await expect(callAdminFunction('admin_create_venue', { p_name: 'A' })).resolves.toEqual({ ok: true, venue_id: 9 })
    expect(db.rpc).toHaveBeenCalledWith('admin_create_venue', { p_name: 'A' })
  })

  it('資料庫丟出 VALIDATION_FAILED：400，details 當成欄位名', async () => {
    fakeDb({ data: null, error: { message: 'VALIDATION_FAILED', details: 'capacity' } })
    await expect(callAdminFunction('admin_update_venue', {}))
      .rejects.toMatchObject({ statusCode: 400, data: { code: 'VALIDATION_FAILED', field: 'capacity' } })
  })

  it.each([
    ['FORBIDDEN', 403],
    ['NOT_FOUND', 404],
    ['CLOSURE_OVERLAP', 409],
    ['PHOTO_LIMIT', 409],
  ])('資料庫丟出 %s（沒有 details）：%i，不帶 field', async (code, status) => {
    fakeDb({ data: null, error: { message: code } })
    const err = await callAdminFunction('admin_create_closure', {}).catch((e: unknown) => e)
    expect(err).toMatchObject({ statusCode: status, data: { code } })
    expect((err as { data: object }).data).not.toHaveProperty('field')
  })

  it('不認得的資料庫錯誤：交給 dbError（變成 500，不把訊息給前端）', async () => {
    const error = { message: 'connection reset' }
    const db = fakeDb({ data: null, error })
    await expect(callAdminFunction('admin_cancel_closure', {})).rejects.toMatchObject({ message: 'DB_ERROR' })
    expect(db.dbError).toHaveBeenCalledWith('admin_cancel_closure', error)
  })

  it('預約衝突：409，補上遮罩後的顧客姓名、場地名稱，保留時間只有保留中的預約才有', async () => {
    const db = fakeDb(
      {
        data: {
          ok: false,
          code: 'BOOKING_CONFLICT',
          conflicts: [
            conflict(),
            conflict({ booking_id: 12, status: 'pending_payment', expires_at: '2026-12-21T10:00:00+08:00' }),
            conflict({ booking_id: 13 }),
          ],
        },
        error: null,
      },
      {
        data: [
          { id: 11, user: { name: '王小明', deleted_at: null }, venue: { name: 'A 羽球場' } },
          { id: 12, user: { name: null, deleted_at: '2026-12-01T00:00:00Z' }, venue: { name: 'B 籃球場' } },
          // 13 查不到（例如剛被刪掉）
        ],
        error: null,
      },
    )
    const err = await callAdminFunction('admin_create_closure', {}).catch((e: unknown) => e)
    expect(db.lookupIds).toHaveBeenCalledWith([11, 12, 13])
    expect(err).toMatchObject({ statusCode: 409, statusMessage: 'BOOKING_CONFLICT' })
    expect((err as { data: unknown }).data).toEqual({
      code: 'BOOKING_CONFLICT',
      conflicts: [
        { booking_id: 11, customer: '王＊明', venue_name: 'A 羽球場', date: '2026-12-25', start_hour: 18, hours: 2, status: 'paid', hold_expires_at: null },
        { booking_id: 12, customer: '已刪除帳號', venue_name: 'B 籃球場', date: '2026-12-25', start_hour: 18, hours: 2, status: 'pending_payment', hold_expires_at: '2026-12-21T02:00:00.000Z' },
        { booking_id: 13, customer: '顧客', venue_name: '', date: '2026-12-25', start_hour: 18, hours: 2, status: 'paid', hold_expires_at: null },
      ],
    })
  })

  it('預約衝突但補查名稱失敗：照樣回 409 和時段，名稱用通用文字（不變成 500）', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fakeDb(
      { data: { ok: false, code: 'BOOKING_CONFLICT', conflicts: [conflict()] }, error: null },
      { data: null, error: { message: 'timeout' } },
    )
    const err = await callAdminFunction('admin_update_venue', {}).catch((e: unknown) => e)
    expect(err).toMatchObject({
      statusCode: 409,
      data: { code: 'BOOKING_CONFLICT', conflicts: [expect.objectContaining({ booking_id: 11, customer: '顧客', venue_name: '', date: '2026-12-25', start_hour: 18 })] },
    })
    expect(console.error).toHaveBeenCalledWith('[admin.conflicts] 補查名稱失敗：', 'timeout')
  })

  it('預約衝突但沒有衝突明細：409、空清單，不去查名稱', async () => {
    const db = fakeDb({ data: { ok: false, code: 'BOOKING_CONFLICT' }, error: null })
    await expect(callAdminFunction('admin_update_venue', {}))
      .rejects.toMatchObject({ statusCode: 409, data: { code: 'BOOKING_CONFLICT', conflicts: [] } })
    expect(db.from).not.toHaveBeenCalled()
  })
})
