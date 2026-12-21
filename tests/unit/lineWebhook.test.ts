// LINE 官方帳號通知（A1，12/21）：
//   server/utils/lineWebhook.ts：簽章、加入好友與封鎖事件、密鑰
//   server/api/webhooks/line.post.ts：收通知、驗簽章、寫進資料庫（用假的資料庫）
import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { friendChanges, lineChannelSecret, lineSignature, verifyLineSignature } from '../../server/utils/lineWebhook'

const SECRET = 'test-channel-secret'
const follow = (userId: string, type = 'follow') => ({ type, source: { type: 'user', userId }, timestamp: 1, mode: 'active' })

describe('lineSignature、verifyLineSignature', () => {
  const raw = JSON.stringify({ destination: 'U0', events: [follow('Uaaa')] })

  it('跟 LINE 文件的算法一樣：base64(HMAC-SHA256(channel secret, 原始內容))', () => {
    expect(lineSignature(raw, SECRET)).toBe(createHmac('sha256', SECRET).update(raw).digest('base64'))
  })

  it('簽章正確就通過', () => {
    expect(verifyLineSignature(raw, lineSignature(raw, SECRET), SECRET)).toBe(true)
  })

  it('內容被改過一個字、用別的密鑰簽、沒帶簽章、簽章長度不同，都不通過', () => {
    const good = lineSignature(raw, SECRET)
    expect(verifyLineSignature(raw.replace('Uaaa', 'Uaab'), good, SECRET)).toBe(false)
    expect(verifyLineSignature(raw, lineSignature(raw, 'other-secret'), SECRET)).toBe(false)
    expect(verifyLineSignature(raw, undefined, SECRET)).toBe(false)
    expect(verifyLineSignature(raw, '', SECRET)).toBe(false)
    expect(verifyLineSignature(raw, good.slice(1), SECRET)).toBe(false)
  })

  it('中文內容照 UTF-8 算', () => {
    const zh = JSON.stringify({ events: [{ type: 'message', message: { text: '明天的場次' } }] })
    expect(verifyLineSignature(zh, createHmac('sha256', SECRET).update(Buffer.from(zh, 'utf8')).digest('base64'), SECRET)).toBe(true)
  })
})

describe('friendChanges', () => {
  it('加入好友 → 是好友；封鎖 → 不是好友', () => {
    expect(friendChanges({ events: [follow('Uaaa'), follow('Ubbb', 'unfollow')] })).toEqual([
      { lineUserId: 'Uaaa', isFriend: true },
      { lineUserId: 'Ubbb', isFriend: false },
    ])
  })

  it('同一個人一次通知裡先封鎖又加回來，以最後一個為準', () => {
    expect(friendChanges({ events: [follow('Uaaa', 'unfollow'), follow('Uaaa'), follow('Ubbb')] })).toEqual([
      { lineUserId: 'Uaaa', isFriend: true },
      { lineUserId: 'Ubbb', isFriend: true },
    ])
    expect(friendChanges({ events: [follow('Uaaa'), follow('Ubbb'), follow('Uaaa', 'unfollow')] })).toEqual([
      { lineUserId: 'Ubbb', isFriend: true },
      { lineUserId: 'Uaaa', isFriend: false },
    ])
  })

  it('訊息、群組的事件、沒有 userId 的不管', () => {
    expect(friendChanges({
      events: [
        { type: 'message', source: { type: 'user', userId: 'Uaaa' } },
        { type: 'follow', source: { type: 'group', groupId: 'Cxxx', userId: 'Uccc' } },
        { type: 'follow', source: { type: 'user' } },
        { type: 'follow', source: { type: 'user', userId: '' } },
        { type: 'follow' },
        null,
      ],
    })).toEqual([])
  })

  it('LINE 後台按「Verify」送來的空通知、格式不對的內容，都是空的', () => {
    expect(friendChanges({ destination: 'U0', events: [] })).toEqual([])
    expect(friendChanges({})).toEqual([])
    expect(friendChanges(null)).toEqual([])
    expect(friendChanges({ events: 'follow' })).toEqual([])
  })
})

describe('lineChannelSecret', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('有設 LINE_MESSAGING_CHANNEL_SECRET 就用它', () => {
    vi.stubEnv('LINE_MESSAGING_CHANNEL_SECRET', 'from-env')
    expect(lineChannelSecret()).toBe('from-env')
  })

  it('沒設、設成空字串，正式環境回 null（不會用開發用的密鑰）', () => {
    vi.stubEnv('LINE_MESSAGING_CHANNEL_SECRET', '')
    expect(lineChannelSecret()).toBeNull()
  })
})

// ---- POST /api/webhooks/line ----

type Handler = (event: object) => Promise<{ ok: true }>
interface Update { values: Record<string, unknown>, column: string, value: string }

/** 假的資料庫：只記下 users 的 update().eq()；failOn 指定的 LINE 編號寫入會失敗 */
function createFakeDb(failOn?: string) {
  const updates: Update[] = []
  const tables: string[] = []
  const db = {
    from(table: string) {
      tables.push(table)
      return {
        update(values: Record<string, unknown>) {
          return {
            async eq(column: string, value: string) {
              updates.push({ values, column, value })
              return { error: value === failOn ? { message: 'boom' } : null }
            },
          }
        },
      }
    },
  }
  return { db, updates, tables }
}

/** 照 LINE 的格式送一則通知：headers 不給就自動用 secret 簽 */
function lineRequest(body: string, headers?: Record<string, string>) {
  return { body, headers: headers ?? { 'x-line-signature': lineSignature(body, SECRET), 'content-length': String(Buffer.byteLength(body)) } }
}

let fake: ReturnType<typeof createFakeDb>
let dbErrors: string[]

async function loadHandler(): Promise<Handler> {
  vi.resetModules()
  return (await import('../../server/api/webhooks/line.post')).default as unknown as Handler
}

function setupGlobals(failOn?: string) {
  fake = createFakeDb(failOn)
  dbErrors = []
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('createError', (options: object) => Object.assign(new Error('HTTP_ERROR'), options))
  vi.stubGlobal('getRequestHeader', (event: { headers: Record<string, string> }, name: string) => event.headers[name])
  vi.stubGlobal('readRawBody', async (event: { body: string }) => event.body)
  vi.stubGlobal('useDb', () => fake.db)
  vi.stubGlobal('dbError', (where: string) => {
    dbErrors.push(where)
    throw Object.assign(new Error('DB_ERROR'), { statusCode: 500 })
  })
  vi.stubGlobal('lineChannelSecret', lineChannelSecret)
  vi.stubGlobal('verifyLineSignature', verifyLineSignature)
  vi.stubGlobal('friendChanges', friendChanges)
}

describe('POST /api/webhooks/line', () => {
  beforeEach(() => {
    vi.stubEnv('LINE_MESSAGING_CHANNEL_SECRET', SECRET)
    setupGlobals()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('加入好友 → is_line_friend = true；封鎖 → false，用 LINE 編號找會員，照順序寫', async () => {
    const handler = await loadHandler()
    const body = JSON.stringify({ destination: 'U0', events: [follow('Uaaa'), follow('Ubbb', 'unfollow')] })
    await expect(handler(lineRequest(body))).resolves.toEqual({ ok: true })
    expect(fake.tables).toEqual(['users', 'users'])
    expect(fake.updates).toEqual([
      { values: { is_line_friend: true }, column: 'line_user_id', value: 'Uaaa' },
      { values: { is_line_friend: false }, column: 'line_user_id', value: 'Ubbb' },
    ])
  })

  it('同一則通知裡同一個人先加後封鎖，只寫一次，以最後一個為準', async () => {
    const handler = await loadHandler()
    const body = JSON.stringify({ events: [follow('Uaaa'), follow('Uaaa', 'unfollow')] })
    await handler(lineRequest(body))
    expect(fake.updates).toEqual([{ values: { is_line_friend: false }, column: 'line_user_id', value: 'Uaaa' }])
  })

  it('LINE 後台按「Verify」（沒有事件）、只有訊息事件 → 回 200，不碰資料庫', async () => {
    const handler = await loadHandler()
    await expect(handler(lineRequest(JSON.stringify({ destination: 'U0', events: [] })))).resolves.toEqual({ ok: true })
    await expect(handler(lineRequest(JSON.stringify({ events: [{ type: 'message', source: { type: 'user', userId: 'Uaaa' } }] })))).resolves.toEqual({ ok: true })
    expect(fake.updates).toEqual([])
  })

  it('找不到這個 LINE 編號的會員（還沒註冊）也回 200：update 只是沒改到任何一筆', async () => {
    const handler = await loadHandler()
    await expect(handler(lineRequest(JSON.stringify({ events: [follow('Unot-registered')] })))).resolves.toEqual({ ok: true })
    expect(fake.updates).toHaveLength(1)
  })

  it('簽章不對、沒帶簽章、用別的密鑰簽 → 400 BAD_SIGNATURE，不碰資料庫', async () => {
    const handler = await loadHandler()
    const body = JSON.stringify({ events: [follow('Uaaa')] })
    for (const headers of [
      { 'x-line-signature': 'not-a-signature' },
      {},
      { 'x-line-signature': lineSignature(body, 'other-secret') },
    ]) {
      await expect(handler(lineRequest(body, headers))).rejects.toMatchObject({ statusCode: 400, statusMessage: 'BAD_SIGNATURE' })
    }
    expect(fake.updates).toEqual([])
  })

  it('簽章對但內容不是 JSON → 400 BAD_JSON', async () => {
    const handler = await loadHandler()
    await expect(handler(lineRequest('{not json'))).rejects.toMatchObject({ statusCode: 400, statusMessage: 'BAD_JSON' })
    expect(fake.updates).toEqual([])
  })

  it('超過 1 MB：看 content-length 就擋；沒帶 content-length 也會量實際內容', async () => {
    const handler = await loadHandler()
    const small = JSON.stringify({ events: [] })
    await expect(handler(lineRequest(small, { 'content-length': String(1024 * 1024 + 1), 'x-line-signature': lineSignature(small, SECRET) })))
      .rejects.toMatchObject({ statusCode: 413 })
    const big = JSON.stringify({ events: [], pad: 'x'.repeat(1024 * 1024) })
    await expect(handler(lineRequest(big, { 'x-line-signature': lineSignature(big, SECRET) }))).rejects.toMatchObject({ statusCode: 413 })
    expect(fake.updates).toEqual([])
  })

  it('剛好 1 MB 還收', async () => {
    const handler = await loadHandler()
    const head = JSON.stringify({ events: [], pad: '' })
    const exact = JSON.stringify({ events: [], pad: 'x'.repeat(1024 * 1024 - Buffer.byteLength(head)) })
    expect(Buffer.byteLength(exact)).toBe(1024 * 1024)
    await expect(handler(lineRequest(exact))).resolves.toEqual({ ok: true })
  })

  it('沒設密鑰（正式環境）→ 503 LINE_NOT_CONFIGURED，不驗簽章也不碰資料庫', async () => {
    vi.stubEnv('LINE_MESSAGING_CHANNEL_SECRET', '')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const handler = await loadHandler()
    await expect(handler(lineRequest(JSON.stringify({ events: [follow('Uaaa')] })))).rejects.toMatchObject({ statusCode: 503, statusMessage: 'LINE_NOT_CONFIGURED' })
    expect(fake.updates).toEqual([])
  })

  it('寫資料庫失敗 → 回 500（dbError），後面的不再寫；LINE 收到非 200 會再送一次', async () => {
    setupGlobals('Ubbb')
    const handler = await loadHandler()
    const body = JSON.stringify({ events: [follow('Uaaa'), follow('Ubbb'), follow('Uccc')] })
    await expect(handler(lineRequest(body))).rejects.toMatchObject({ statusCode: 500 })
    expect(dbErrors).toEqual(['line.friend'])
    expect(fake.updates.map(u => u.value)).toEqual(['Uaaa', 'Ubbb'])
  })
})
