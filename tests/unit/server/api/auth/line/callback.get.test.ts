import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// LINE 登入完成後回到網站的檢查（server/api/auth/line/callback.get.ts）：
// state 對不上、取消、LINE 沒回應、驗證失敗都不能登入；state 只能用一次。

type Handler = typeof import('../../../../../../server/api/auth/line/callback.get').default
type FakeEvent = Parameters<Handler>[0]

const ORIGIN = 'https://venue.example'
const OAUTH = { state: 'state-0123456789abcdef', nonce: 'nonce-abcdef', redirect: '/venues/3' }
const TOKEN_URL = 'https://api.line.me/oauth2/v2.1/token'
const VERIFY_URL = 'https://api.line.me/oauth2/v2.1/verify'

interface FetchOptions { method: string, headers: Record<string, string>, body: string, timeout: number }

let calls: string[]
let query: Record<string, unknown>
let oauth: typeof OAUTH | null
const sendRedirect = vi.fn((_e: unknown, to: string) => `redirect:${to}`)
const completeLogin = vi.fn(async (_e: unknown, _line: { userId: string, displayName: string }, backTo: string) => `${backTo}?logged-in`)
const lineFetch = vi.fn<(url: string, opts: FetchOptions) => Promise<unknown>>()

async function loadHandler(): Promise<Handler> {
  return (await import('../../../../../../server/api/auth/line/callback.get')).default
}

async function callback(q: Record<string, unknown>) {
  query = q
  const handler = await loadHandler()
  return handler({} as FakeEvent)
}

/** LINE 正常回應：換到 token、驗證後回傳這個人 */
function lineAnswers(idToken: Record<string, unknown> = { sub: 'U1234', name: '小明' }) {
  lineFetch.mockImplementation(async (url) => {
    if (url === TOKEN_URL) return { id_token: 'id-token-xyz' }
    if (url === VERIFY_URL) return idToken
    throw new Error(`unexpected url ${url}`)
  })
}

describe('LINE 登入回呼', () => {
  beforeEach(() => {
    calls = []
    query = {}
    oauth = { ...OAUTH }
    sendRedirect.mockClear()
    completeLogin.mockClear()
    lineFetch.mockReset()
    vi.stubEnv('LINE_LOGIN_CHANNEL_ID', 'channel-id')
    vi.stubEnv('LINE_LOGIN_CHANNEL_SECRET', 'channel-secret')
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
    vi.stubGlobal('getQuery', () => query)
    vi.stubGlobal('readOauth', async () => {
      calls.push('readOauth')
      return oauth
    })
    vi.stubGlobal('clearOauth', () => calls.push('clearOauth'))
    vi.stubGlobal('sendRedirect', sendRedirect)
    vi.stubGlobal('siteOrigin', () => ORIGIN)
    vi.stubGlobal('$fetch', lineFetch)
    vi.stubGlobal('completeLogin', completeLogin)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  describe('正常登入', () => {
    it('用 code 換 token、請 LINE 驗證 ID token，再找帳號、導回原本的頁面', async () => {
      lineAnswers()
      const result = await callback({ state: OAUTH.state, code: 'auth-code' })

      expect(lineFetch).toHaveBeenCalledTimes(2)
      const [tokenUrl, tokenOpts] = lineFetch.mock.calls[0]!
      expect(tokenUrl).toBe(TOKEN_URL)
      expect(tokenOpts).toMatchObject({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, timeout: 10_000 })
      expect(Object.fromEntries(new URLSearchParams(tokenOpts.body))).toEqual({
        grant_type: 'authorization_code',
        code: 'auth-code',
        redirect_uri: `${ORIGIN}/api/auth/line/callback`,
        client_id: 'channel-id',
        client_secret: 'channel-secret',
      })

      const [verifyUrl, verifyOpts] = lineFetch.mock.calls[1]!
      expect(verifyUrl).toBe(VERIFY_URL)
      expect(verifyOpts).toMatchObject({ method: 'POST', timeout: 10_000 })
      // nonce 要是這一次登入的，才擋得住拿別次的 ID token 重放
      expect(Object.fromEntries(new URLSearchParams(verifyOpts.body))).toEqual({
        id_token: 'id-token-xyz',
        client_id: 'channel-id',
        nonce: OAUTH.nonce,
      })

      expect(completeLogin).toHaveBeenCalledWith(expect.anything(), { userId: 'U1234', displayName: '小明' }, OAUTH.redirect)
      expect(result).toBe(`redirect:${OAUTH.redirect}?logged-in`)
    })

    it('LINE 沒給顯示名稱：用空字串', async () => {
      lineAnswers({ sub: 'U1234' })
      await callback({ state: OAUTH.state, code: 'auth-code' })
      expect(completeLogin).toHaveBeenCalledWith(expect.anything(), { userId: 'U1234', displayName: '' }, OAUTH.redirect)
    })

    it('state 只能用一次：讀完馬上清掉', async () => {
      lineAnswers()
      await callback({ state: OAUTH.state, code: 'auth-code' })
      expect(calls).toEqual(['readOauth', 'clearOauth'])
    })
  })

  describe('不登入、回原本的頁面（不問 LINE）', () => {
    it.each([
      ['顧客在 LINE 按取消（帶 error）', { error: 'access_denied', state: OAUTH.state, code: 'auth-code' }],
      ['state 錯一個字', { state: `${OAUTH.state.slice(0, -1)}X`, code: 'auth-code' }],
      ['state 長度不同', { state: OAUTH.state.slice(0, -1), code: 'auth-code' }],
      ['state 是空字串', { state: '', code: 'auth-code' }],
      ['沒帶 state', { code: 'auth-code' }],
      ['state 帶了兩次（陣列）', { state: [OAUTH.state, OAUTH.state], code: 'auth-code' }],
      ['沒帶 code', { state: OAUTH.state }],
      ['code 帶了兩次（陣列）', { state: OAUTH.state, code: ['a', 'b'] }],
    ])('%s', async (_label, q) => {
      lineAnswers()
      const result = await callback(q)
      expect(result).toBe(`redirect:${OAUTH.redirect}`)
      expect(lineFetch).not.toHaveBeenCalled()
      expect(completeLogin).not.toHaveBeenCalled()
      expect(calls).toContain('clearOauth')
    })

    it('沒有 line_oauth Cookie（超過 10 分鐘、或不是從這裡發起）：回首頁', async () => {
      oauth = null
      lineAnswers()
      const result = await callback({ state: OAUTH.state, code: 'auth-code' })
      expect(result).toBe('redirect:/')
      expect(lineFetch).not.toHaveBeenCalled()
      expect(completeLogin).not.toHaveBeenCalled()
      expect(calls).toEqual(['readOauth', 'clearOauth'])
    })
  })

  describe('LINE 那邊失敗：不登入、回原本的頁面', () => {
    it.each([
      ['換 token 失敗（code 過期或被重複使用）', TOKEN_URL],
      ['驗證 ID token 失敗（nonce 不對、過期）', VERIFY_URL],
    ])('%s', async (_label, failingUrl) => {
      lineFetch.mockImplementation(async (url) => {
        if (url === failingUrl) throw Object.assign(new Error('Bad Request'), { data: { error: 'invalid_grant' } })
        return url === TOKEN_URL ? { id_token: 'id-token-xyz' } : { sub: 'U1234' }
      })
      const result = await callback({ state: OAUTH.state, code: 'auth-code' })
      expect(result).toBe(`redirect:${OAUTH.redirect}`)
      expect(completeLogin).not.toHaveBeenCalled()
      // 細節只記在伺服器紀錄
      expect(console.error).toHaveBeenCalledWith('[line-login] 驗證失敗：', { error: 'invalid_grant' })
    })

    it('LINE 逾時（沒有 data）：記下錯誤訊息', async () => {
      lineFetch.mockRejectedValue(new Error('timeout'))
      const result = await callback({ state: OAUTH.state, code: 'auth-code' })
      expect(result).toBe(`redirect:${OAUTH.redirect}`)
      expect(console.error).toHaveBeenCalledWith('[line-login] 驗證失敗：', 'timeout')
    })

    it.each([
      ['沒有 sub', {}],
      ['sub 是空字串', { sub: '' }],
    ])('驗證結果%s', async (_label, idToken) => {
      lineAnswers(idToken)
      const result = await callback({ state: OAUTH.state, code: 'auth-code' })
      expect(result).toBe(`redirect:${OAUTH.redirect}`)
      expect(completeLogin).not.toHaveBeenCalled()
    })
  })
})
