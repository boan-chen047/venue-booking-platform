// 每一個從外面進來的請求都先經過這裡計次（server/middleware/rateLimit.ts）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as rateLimit from '../../../../server/utils/rateLimit'

interface FakeEvent { path: string, method: string, headers: Record<string, string>, node: { req: { headers: Record<string, string> } }, out: Record<string, string> }
type Handler = (event: FakeEvent) => Promise<void>

let handler: Handler
let session: { userId: number } | null
let role: 'customer' | 'admin'
let authReads: number

function request(path: string, headers: Record<string, string> = {}): FakeEvent {
  const h = { 'x-forwarded-for': '1.2.3.4', ...headers }
  return { path, method: 'GET', headers: h, node: { req: { headers: h } }, out: {} }
}
/** 打 n 次，回傳最後一次的錯誤（沒被擋是 null） */
async function send(n: number, make: () => FakeEvent) {
  let last: { event: FakeEvent, error: Record<string, unknown> | null } = { event: make(), error: null }
  for (let i = 0; i < n; i++) {
    const event = make()
    last = { event, error: await handler(event).then(() => null, e => e) }
  }
  return last
}

beforeEach(async () => {
  session = null
  role = 'customer'
  authReads = 0
  vi.stubEnv('VERCEL', '1')
  vi.stubGlobal('defineEventHandler', (h: unknown) => h)
  vi.stubGlobal('createError', (o: { message?: string }) => Object.assign(new Error(o.message), o))
  vi.stubGlobal('getRequestHeader', (e: FakeEvent, n: string) => e.node.req.headers[n])
  vi.stubGlobal('setResponseHeader', (e: FakeEvent, n: string, v: unknown) => { e.out[n] = String(v) })
  vi.stubGlobal('readSession', async () => session)
  vi.stubGlobal('getAuth', async () => {
    authReads++
    return session ? { state: 'member', user: { id: session.userId, role } } : { state: 'guest' }
  })
  vi.resetModules()
  for (const [k, v] of Object.entries(await import('../../../../server/utils/rateLimit'))) vi.stubGlobal(k, v)
  handler = (await import('../../../../server/middleware/rateLimit')).default as unknown as Handler
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('請求次數上限', () => {
  it('訪客 300 次以內放行，第 301 次回 429、Retry-After 和要等幾秒', async () => {
    expect((await send(rateLimit.GUEST_LIMIT, () => request('/api/venues'))).error).toBeNull()
    const { event, error } = await send(1, () => request('/api/venues'))
    expect(error).toMatchObject({ statusCode: 429, statusMessage: 'RATE_LIMITED', data: { code: 'RATE_LIMITED', scope: 'general', retry_after: 60 } })
    expect(error!.message).toBe('操作太頻繁，請等 60 秒後再試')
    expect(event.out['Retry-After']).toBe('60')
  })

  it('打不同的頁面和 API 合在一起算', async () => {
    let i = 0
    expect((await send(301, () => request(i++ % 2 ? '/venues/1' : '/api/stats/today'))).error).toMatchObject({ statusCode: 429 })
  })

  it('產生頁面時內部呼叫的 API 不再計次', async () => {
    const page = request('/')
    await handler(page)
    // 框架會把外面那個請求的標頭原樣帶給內部的呼叫
    expect((await send(400, () => ({ ...request('/api/venues'), node: { req: { headers: { ...page.node.req.headers } } } }))).error).toBeNull()
  })

  it('外面的人自己帶內部標記沒有用', async () => {
    expect((await send(301, () => request('/api/venues', { 'x-rate-counted': 'guess' }))).error).toMatchObject({ statusCode: 429 })
  })

  it('綠界、LINE 的通知、排程、登入流程不限制', async () => {
    for (const p of ['/api/webhooks/ecpay', '/api/webhooks/ecpay/return', '/api/webhooks/line', '/api/cron/confirm-refunds', '/api/auth/line', '/api/auth/line/callback?code=x', '/api/auth/logout']) {
      expect((await send(320, () => request(p))).error, p).toBeNull()
    }
  })

  it('只有列出來的網址不限制，相似的照樣計次', async () => {
    expect((await send(301, () => request('/api/auth/../venues'))).error).toMatchObject({ statusCode: 429 })
  })

  it('有登入的用帳號計算：同一個網路的別人不受影響', async () => {
    session = { userId: 1 }
    expect((await send(61, () => request('/api/venues'))).error).toMatchObject({ statusCode: 429 })
    session = { userId: 2 }
    expect((await send(1, () => request('/api/venues'))).error).toBeNull()
    session = null
    expect((await send(1, () => request('/api/venues'))).error).toBeNull()
  })

  it('管理者不限制', async () => {
    session = { userId: 9 }
    role = 'admin'
    expect((await send(300, () => request('/api/admin/bookings'))).error).toBeNull()
  })

  it('平常不多查資料庫；被擋的時候也只查一次是不是管理者', async () => {
    session = { userId: 1 }
    await send(60, () => request('/api/venues'))
    expect(authReads).toBe(0)
    await send(50, () => request('/api/venues'))
    expect(authReads).toBe(1)
  })

  it('RATE_LIMIT=off（壓力測試用）時不限制', async () => {
    vi.stubEnv('RATE_LIMIT', 'off')
    expect((await send(400, () => request('/api/venues'))).error).toBeNull()
  })

  it('不在 Vercel 上時不相信 x-forwarded-for（誰都能自己填）', async () => {
    vi.stubEnv('VERCEL', '')
    let i = 0
    const make = () => {
      const e = request('/api/venues', { 'x-forwarded-for': `9.9.9.${i++}` })
      Object.assign(e.node.req, { socket: { remoteAddress: '127.0.0.1' } })
      return e
    }
    expect((await send(301, make)).error).toMatchObject({ statusCode: 429 })
  })
})
