import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cronScope, requireCronSecret } from '../../../../server/utils/cron'

// 排程 API 的密鑰檢查（server/utils/cron.ts）。
// 測試環境沒有 import.meta.dev，跑的是正式環境的檢查。

type FakeEvent = Parameters<typeof requireCronSecret>[0]
const SECRET = 'cron-secret-0123456789'

function eventWith(authorization?: string): FakeEvent {
  return { headers: authorization === undefined ? {} : { authorization } } as unknown as FakeEvent
}

describe('requireCronSecret 排程密鑰', () => {
  beforeEach(() => {
    vi.stubGlobal('createError', (options: object) => Object.assign(new Error('HTTP_ERROR'), options))
    vi.stubGlobal('getHeader', (event: { headers: Record<string, string> }, name: string) => event.headers[name])
    vi.stubEnv('CRON_SECRET', SECRET)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('Authorization: Bearer <密鑰> 通過', () => {
    expect(() => requireCronSecret(eventWith(`Bearer ${SECRET}`))).not.toThrow()
  })

  it.each([
    ['沒帶 Authorization', undefined],
    ['空字串', ''],
    ['錯一個字（長度一樣）', `Bearer ${SECRET.slice(0, -1)}X`],
    ['多一個字', `Bearer ${SECRET}X`],
    ['少一個字', `Bearer ${SECRET.slice(0, -1)}`],
    ['小寫 bearer', `bearer ${SECRET}`],
    ['只有密鑰、沒有 Bearer', SECRET],
    ['Bearer 後面兩個空白', `Bearer  ${SECRET}`],
    ['前面多一個空白', ` Bearer ${SECRET}`],
    ['Basic', `Basic ${SECRET}`],
  ])('%s：401 UNAUTHENTICATED', (_label, header) => {
    expect(() => requireCronSecret(eventWith(header)))
      .toThrow(expect.objectContaining({ statusCode: 401, statusMessage: 'UNAUTHENTICATED' }))
  })

  it('字數一樣但位元組數不同（中文）：回 401，不會因為長度不同而丟出別的錯', () => {
    vi.stubEnv('CRON_SECRET', '密鑰')
    expect(() => requireCronSecret(eventWith('Bearer 密鑰'))).not.toThrow()
    // 'ab' 跟 '密鑰' 一樣是 2 個字，但位元組數不同
    expect(() => requireCronSecret(eventWith('Bearer ab')))
      .toThrow(expect.objectContaining({ statusCode: 401 }))
  })

  it.each([
    ['沒設定', undefined],
    ['空字串', ''],
  ])('CRON_SECRET %s：500 SERVER_MISCONFIGURED（不會讓任何請求通過）', (_label, value) => {
    vi.stubEnv('CRON_SECRET', value)
    for (const header of [undefined, '', 'Bearer ', 'Bearer undefined']) {
      expect(() => requireCronSecret(eventWith(header)))
        .toThrow(expect.objectContaining({ statusCode: 500, statusMessage: 'SERVER_MISCONFIGURED' }))
    }
  })
})

describe('cronScope 排程處理範圍', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('正式環境：全部資料但跳過測試帳號，不看請求內容帶的 booking_ids', async () => {
    const readBody = vi.fn(async () => ({ booking_ids: [1, 2] }))
    vi.stubGlobal('readBody', readBody)
    expect(await cronScope({} as FakeEvent)).toEqual({ skipTestAccounts: true })
    expect(readBody).not.toHaveBeenCalled()
  })
})
