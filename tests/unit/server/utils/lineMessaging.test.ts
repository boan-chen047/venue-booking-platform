import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canPushLine, fetchLineFriend, pushErrorText, pushLine, syncLineFriend } from '../../../../server/utils/lineMessaging'
import { called, fakeDb } from '../../support/fakeDb'

// 呼叫 LINE Messaging API（server/utils/lineMessaging.ts）。這裡走正式環境的分支，fetch 換成假的，不會真的連到 LINE。

const PUSH = { to: 'U1', messages: [{ type: 'text', text: 'hi' }], retryKey: 'key-1' }
const fetchMock = vi.fn()
const respond = (status: number, body: unknown = {}) => fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }))

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('testDoubles', () => null)
  vi.stubEnv('LINE_MESSAGING_CHANNEL_ACCESS_TOKEN', 'token-1')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('pushLine', () => {
  it('照 LINE 的格式送：金鑰、retry key、收件人、訊息', async () => {
    respond(200)
    expect(await pushLine(PUSH)).toEqual({ ok: true })
    const [url, options] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://api.line.me/v2/bot/message/push')
    expect(options.method).toBe('POST')
    expect(options.headers).toMatchObject({ 'authorization': 'Bearer token-1', 'x-line-retry-key': 'key-1' })
    expect(JSON.parse(options.body)).toEqual({ to: 'U1', messages: PUSH.messages })
    expect(options.signal).toBeInstanceOf(AbortSignal)
  })

  it('409（這把 key 送過了）算成功：上次其實有送到', async () => {
    respond(409, { message: 'The retry key is already accepted' })
    expect(await pushLine(PUSH)).toEqual({ ok: true })
  })

  it('LINE 回錯誤：把原因帶回來，不丟錯', async () => {
    respond(429, { message: 'You have reached your monthly limit.' })
    expect(await pushLine(PUSH)).toEqual({ ok: false, error: 'LINE 這個月的推播則數用完了' })
  })

  it('錯誤的內容不是 JSON 也不會丟錯', async () => {
    fetchMock.mockResolvedValue(new Response('<html>', { status: 502 }))
    expect(await pushLine(PUSH)).toEqual({ ok: false, error: 'LINE 回錯誤（502）' })
  })

  it('連不上、逾時：LINE 沒有回應', async () => {
    fetchMock.mockRejectedValue(new Error('timeout'))
    expect(await pushLine(PUSH)).toEqual({ ok: false, error: 'LINE 沒有回應' })
  })

  it('沒設金鑰：不呼叫 LINE', async () => {
    vi.stubEnv('LINE_MESSAGING_CHANNEL_ACCESS_TOKEN', '')
    expect(canPushLine()).toBe(false)
    expect((await pushLine(PUSH)).ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('pushErrorText 後台看到的失敗原因', () => {
  it.each([
    [400, '', 'LINE 不接受這則訊息（收件人不存在或內容有誤）'],
    [401, '', 'LINE 金鑰不對或已經失效'],
    [403, '', 'LINE 金鑰不對或已經失效'],
    [429, 'The API rate limit has been exceeded. Try again later.', 'LINE 說推播太頻繁'],
    [500, '', 'LINE 回錯誤（500）'],
  ])('%i %s → %s', (status, message, expected) => {
    expect(pushErrorText(status, message)).toBe(expected)
  })
})

describe('fetchLineFriend 是不是好友', () => {
  it.each([[200, true], [404, false], [401, null], [500, null]])('LINE 回 %i → %s', async (status, expected) => {
    respond(status)
    expect(await fetchLineFriend('U1')).toBe(expected)
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.line.me/v2/bot/profile/U1')
  })

  it('連不上、沒設金鑰：不知道', async () => {
    fetchMock.mockRejectedValue(new Error('timeout'))
    expect(await fetchLineFriend('U1')).toBeNull()
    vi.stubEnv('LINE_MESSAGING_CHANNEL_ACCESS_TOKEN', '')
    expect(await fetchLineFriend('U1')).toBeNull()
  })
})

describe('syncLineFriend 登入時對一次好友狀態', () => {
  const setup = (error: unknown = null) => {
    const fake = fakeDb(() => ({ error }))
    vi.stubGlobal('useDb', () => fake.db)
    return fake
  }

  it('先加好友才註冊的人：改成好友', async () => {
    const fake = setup()
    respond(200)
    expect(await syncLineFriend({ id: 7, lineUserId: 'U1', isFriend: false })).toBe(true)
    expect(fake.queries[0]).toMatchObject({ table: 'users', op: 'update', payload: { is_line_friend: true } })
    expect(called(fake.queries[0]!, 'eq', 'id', 7)).toBe(true)
  })

  it('封鎖的通知漏掉了：改成不是好友', async () => {
    setup()
    respond(404)
    expect(await syncLineFriend({ id: 7, lineUserId: 'U1', isFriend: true })).toBe(false)
  })

  it('跟記的一樣、或查不到：不寫資料庫，照原本的', async () => {
    const fake = setup()
    respond(200)
    expect(await syncLineFriend({ id: 7, lineUserId: 'U1', isFriend: true })).toBe(true)
    respond(500)
    expect(await syncLineFriend({ id: 7, lineUserId: 'U1', isFriend: true })).toBe(true)
    expect(fake.queries).toEqual([])
  })

  it('寫不進去也不丟錯，不能擋住登入', async () => {
    setup({ message: 'boom' })
    respond(200)
    expect(await syncLineFriend({ id: 7, lineUserId: 'U1', isFriend: false })).toBe(false)
  })
})
