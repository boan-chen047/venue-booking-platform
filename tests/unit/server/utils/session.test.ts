import { SignJWT } from 'jose'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// 登入相關 Cookie（server/utils/session.ts）：簽章、用途、期限、格式檢查。
// session.ts 把密鑰存在模組變數裡，所以每個測試重新載入模組，才能換 SESSION_SECRET。

type SessionModule = typeof import('../../../../server/utils/session')
type FakeEvent = Parameters<SessionModule['readSession']>[0]

interface CookieOptions { httpOnly?: boolean, secure?: boolean, sameSite?: string, path?: string, maxAge?: number }

const SECRET = 's'.repeat(32)
const OTHER_SECRET = 'o'.repeat(32)
const DAY_S = 24 * 3600
const START = Date.parse('2026-12-21T00:00:00.000Z')

// 測試用的瀏覽器：記下伺服器設定、刪除的 Cookie
function makeBrowser() {
  const jar = new Map<string, string>()
  const options = new Map<string, CookieOptions>()
  const deleted: Array<{ name: string, opts: CookieOptions }> = []
  const event = {} as FakeEvent
  vi.stubGlobal('setCookie', (_e: unknown, name: string, value: string, opts: CookieOptions) => {
    jar.set(name, value)
    options.set(name, opts)
  })
  vi.stubGlobal('getCookie', (_e: unknown, name: string) => jar.get(name))
  vi.stubGlobal('deleteCookie', (_e: unknown, name: string, opts: CookieOptions) => {
    jar.delete(name)
    deleted.push({ name, opts })
  })
  return { event, jar, options, deleted }
}

/** secret 給 null 表示沒設定這個環境變數 */
async function loadSession(secret: string | null = SECRET): Promise<SessionModule> {
  vi.resetModules()
  vi.stubEnv('SESSION_SECRET', secret ?? undefined)
  return import('../../../../server/utils/session')
}

/** 用指定的密鑰、演算法自己簽一個 JWT（模擬攻擊者或格式錯誤的內容） */
async function forge(claims: Record<string, unknown>, opts: { secret?: string, alg?: string, expSeconds?: number } = {}) {
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT(claims)
    .setProtectedHeader({ alg: opts.alg ?? 'HS256' })
    .setIssuedAt(now)
    .setExpirationTime(now + (opts.expSeconds ?? 3600))
    .sign(new TextEncoder().encode(opts.secret ?? SECRET))
}

const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

describe('session.ts 登入 Cookie', () => {
  beforeEach(() => {
    vi.stubGlobal('createError', (options: object) => Object.assign(new Error('HTTP_ERROR'), options))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  describe('寫入再讀回', () => {
    it('session：讀回同一個帳號與 token 版本', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      await s.setSession(b.event, { userId: 7, tokenVersion: 3 })
      expect(await s.readSession(b.event)).toEqual({ userId: 7, tokenVersion: 3 })
    })

    it('signup：讀回 LINE 編號與顯示名稱', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      await s.setSignup(b.event, { lineUserId: 'U123', lineDisplayName: '小明' })
      expect(await s.readSignup(b.event)).toEqual({ lineUserId: 'U123', lineDisplayName: '小明' })
    })

    it('line_oauth：讀回 state、nonce 與要導回的頁面', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      await s.setOauth(b.event, { state: 'st', nonce: 'nc', redirect: '/venues/3' })
      expect(await s.readOauth(b.event)).toEqual({ state: 'st', nonce: 'nc', redirect: '/venues/3' })
    })

    it('讀回只帶需要的欄位，不帶 purpose、iat、exp', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      await s.setSession(b.event, { userId: 1, tokenVersion: 0 })
      expect(Object.keys((await s.readSession(b.event))!)).toEqual(['userId', 'tokenVersion'])
    })

    it('沒有 Cookie 就是沒登入', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      expect(await s.readSession(b.event)).toBeNull()
      expect(await s.readSignup(b.event)).toBeNull()
      expect(await s.readOauth(b.event)).toBeNull()
    })
  })

  describe('Cookie 設定', () => {
    it.each([
      ['session', 'setSession', { userId: 1, tokenVersion: 0 }, 30 * DAY_S],
      ['signup', 'setSignup', { lineUserId: 'U1', lineDisplayName: 'A' }, 30 * 60],
      ['line_oauth', 'setOauth', { state: 'a', nonce: 'b', redirect: '/' }, 10 * 60],
    ] as const)('%s：httpOnly、正式環境只走 HTTPS、sameSite lax、整站有效、期限正確', async (name, setter, claims, maxAge) => {
      const s = await loadSession()
      const b = makeBrowser()
      await (s[setter] as (e: FakeEvent, c: typeof claims) => Promise<void>)(b.event, claims)
      // 測試環境沒有 import.meta.dev，跑的是正式環境的設定
      expect(b.options.get(name)).toEqual({ httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge })
    })
  })

  describe('偽造、竄改都讀不出來', () => {
    it('內容被改過一個字', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      await s.setSession(b.event, { userId: 7, tokenVersion: 0 })
      const [header, , signature] = b.jar.get('session')!.split('.')
      const payload = b64url({ userId: 8, tokenVersion: 0, purpose: 'session', iat: 1, exp: 9_999_999_999 })
      b.jar.set('session', `${header}.${payload}.${signature}`)
      expect(await s.readSession(b.event)).toBeNull()
    })

    it('簽章被改過', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      await s.setSession(b.event, { userId: 7, tokenVersion: 0 })
      // 改簽章的第一個字（最後一個字有幾個位元是補位，改了可能還是同一個簽章）
      const [header, payload, signature] = b.jar.get('session')!.split('.') as [string, string, string]
      const first = signature[0] === 'A' ? 'B' : 'A'
      b.jar.set('session', `${header}.${payload}.${first}${signature.slice(1)}`)
      expect(await s.readSession(b.event)).toBeNull()
    })

    it('alg: none（沒有簽章）', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      const now = Math.floor(Date.now() / 1000)
      const unsigned = `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({ userId: 1, tokenVersion: 0, purpose: 'session', iat: now, exp: now + 3600 })}.`
      b.jar.set('session', unsigned)
      expect(await s.readSession(b.event)).toBeNull()
    })

    it('別的密鑰簽的', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      b.jar.set('session', await forge({ userId: 1, tokenVersion: 0, purpose: 'session' }, { secret: OTHER_SECRET }))
      expect(await s.readSession(b.event)).toBeNull()
    })

    it('同一把密鑰但不是 HS256（只收 HS256）', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      b.jar.set('session', await forge({ userId: 1, tokenVersion: 0, purpose: 'session' }, { alg: 'HS512' }))
      expect(await s.readSession(b.event)).toBeNull()
    })

    it('不是 JWT 的亂碼', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      b.jar.set('session', 'not-a-jwt')
      expect(await s.readSession(b.event)).toBeNull()
    })

    it('同一把密鑰簽、HS256，但欄位型別不對', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      for (const claims of [
        { userId: '1', tokenVersion: 0, purpose: 'session' },
        { userId: 1, purpose: 'session' },
        { userId: 1, tokenVersion: null, purpose: 'session' },
      ]) {
        b.jar.set('session', await forge(claims))
        expect(await s.readSession(b.event), JSON.stringify(claims)).toBeNull()
      }
      b.jar.set('signup', await forge({ lineUserId: 123, lineDisplayName: 'A', purpose: 'signup' }))
      expect(await s.readSignup(b.event)).toBeNull()
      b.jar.set('line_oauth', await forge({ state: 'a', nonce: 'b', purpose: 'line_oauth' }))
      expect(await s.readOauth(b.event)).toBeNull()
    })
  })

  describe('三種 Cookie 不能互相冒用（purpose）', () => {
    it('signup 的內容搬去當 session 用', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      await s.setSignup(b.event, { lineUserId: 'U1', lineDisplayName: 'A' })
      b.jar.set('session', b.jar.get('signup')!)
      expect(await s.readSession(b.event)).toBeNull()
    })

    it('session 的內容搬去當 signup、line_oauth 用', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      await s.setSession(b.event, { userId: 1, tokenVersion: 0 })
      b.jar.set('signup', b.jar.get('session')!)
      b.jar.set('line_oauth', b.jar.get('session')!)
      expect(await s.readSignup(b.event)).toBeNull()
      expect(await s.readOauth(b.event)).toBeNull()
    })

    it('即使內容剛好也有 signup 需要的欄位，purpose 不同仍讀不出來', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      b.jar.set('signup', await forge({ lineUserId: 'U1', lineDisplayName: 'A', purpose: 'session' }))
      expect(await s.readSignup(b.event)).toBeNull()
    })

    it('寫入時帶的 purpose 會被蓋掉，不能自己指定用途', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      await s.setSession(b.event, { userId: 1, tokenVersion: 0, purpose: 'signup', lineUserId: 'U1', lineDisplayName: 'A' } as never)
      b.jar.set('signup', b.jar.get('session')!)
      expect(await s.readSignup(b.event)).toBeNull()
      expect(await s.readSession(b.event)).toEqual({ userId: 1, tokenVersion: 0 })
    })
  })

  describe('期限', () => {
    it.each([
      ['session', 30 * DAY_S],
      ['signup', 30 * 60],
      ['line_oauth', 10 * 60],
    ] as const)('%s：到期前 1 秒還有效，到期那一秒就無效', async (name, seconds) => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(START)
      const s = await loadSession()
      const b = makeBrowser()
      if (name === 'session') await s.setSession(b.event, { userId: 1, tokenVersion: 0 })
      if (name === 'signup') await s.setSignup(b.event, { lineUserId: 'U1', lineDisplayName: 'A' })
      if (name === 'line_oauth') await s.setOauth(b.event, { state: 'a', nonce: 'b', redirect: '/' })
      const read = () => name === 'session' ? s.readSession(b.event) : name === 'signup' ? s.readSignup(b.event) : s.readOauth(b.event)

      vi.setSystemTime(START + (seconds - 1) * 1000)
      expect(await read()).not.toBeNull()
      vi.setSystemTime(START + seconds * 1000)
      expect(await read()).toBeNull()
    })
  })

  describe('SESSION_SECRET 設定', () => {
    it('剛好 32 個字元可以用', async () => {
      const s = await loadSession('x'.repeat(32))
      const b = makeBrowser()
      await s.setSession(b.event, { userId: 1, tokenVersion: 0 })
      expect(await s.readSession(b.event)).toEqual({ userId: 1, tokenVersion: 0 })
    })

    it.each([
      ['31 個字元', 'x'.repeat(31)],
      ['沒設定', null],
    ])('%s：發登入憑證時回 500 SERVER_MISCONFIGURED', async (_label, secret) => {
      const s = await loadSession(secret)
      const b = makeBrowser()
      await expect(s.setSession(b.event, { userId: 1, tokenVersion: 0 }))
        .rejects.toMatchObject({ statusCode: 500, statusMessage: 'SERVER_MISCONFIGURED' })
      expect(b.jar.size).toBe(0)
    })

    it('sessionSecret：回傳 SESSION_SECRET 本身（LINE 編號雜湊值用）', async () => {
      const s = await loadSession(SECRET)
      expect(s.sessionSecret()).toBe(SECRET)
    })

    it.each([
      ['31 個字元', 'x'.repeat(31)],
      ['沒設定', null],
    ])('sessionSecret：%s 一樣丟 500 SERVER_MISCONFIGURED，不會回傳太短或空的密鑰', async (_label, secret) => {
      const s = await loadSession(secret)
      expect(() => s.sessionSecret()).toThrow(expect.objectContaining({ statusCode: 500, statusMessage: 'SERVER_MISCONFIGURED' }))
    })

    it('換了密鑰，舊的憑證就讀不出來', async () => {
      const before = await loadSession(SECRET)
      const b = makeBrowser()
      await before.setSession(b.event, { userId: 1, tokenVersion: 0 })
      const after = await loadSession(OTHER_SECRET)
      expect(await after.readSession(b.event)).toBeNull()
    })
  })

  describe('清除', () => {
    it('登出：三種 Cookie 都清掉，path 跟設定時一樣', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      await s.setSession(b.event, { userId: 1, tokenVersion: 0 })
      await s.setSignup(b.event, { lineUserId: 'U1', lineDisplayName: 'A' })
      await s.setOauth(b.event, { state: 'a', nonce: 'b', redirect: '/' })
      s.clearLogin(b.event)
      expect(b.jar.size).toBe(0)
      expect(b.deleted).toEqual([
        { name: 'session', opts: { path: '/' } },
        { name: 'signup', opts: { path: '/' } },
        { name: 'line_oauth', opts: { path: '/' } },
      ])
    })

    it('完成註冊：只清 signup，session 留著', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      await s.setSession(b.event, { userId: 1, tokenVersion: 0 })
      await s.setSignup(b.event, { lineUserId: 'U1', lineDisplayName: 'A' })
      s.clearSignup(b.event)
      expect([...b.jar.keys()]).toEqual(['session'])
      expect(b.deleted).toEqual([{ name: 'signup', opts: { path: '/' } }])
    })

    it('LINE 回來後：只清 line_oauth', async () => {
      const s = await loadSession()
      const b = makeBrowser()
      await s.setSession(b.event, { userId: 1, tokenVersion: 0 })
      await s.setOauth(b.event, { state: 'a', nonce: 'b', redirect: '/' })
      s.clearOauth(b.event)
      expect([...b.jar.keys()]).toEqual(['session'])
      expect(b.deleted).toEqual([{ name: 'line_oauth', opts: { path: '/' } }])
    })
  })
})
