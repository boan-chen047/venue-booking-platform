import { afterEach, describe, expect, it, vi } from 'vitest'
import { currentUserId, getAuth, requireAdmin, requireMember } from '../../../../server/utils/currentUser'
import { fakeCreateError, fakeDb, fakeDbError } from '../../support/fakeDb'

// 目前是誰在操作（server/utils/currentUser.ts）：登入憑證要跟資料庫比對，才算已完成註冊的會員。

type FakeEvent = Parameters<typeof getAuth>[0]

interface UserRow {
  id: number
  name: string | null
  phone: string | null
  role: string
  is_line_friend: boolean
  suspended_at: string | null
  suspend_reason: string | null
  banned_until: string | null
  ban_reason: string | null
  token_version: number
  deleted_at: string | null
  deletion_requested_at: string | null
}

const user = (o: Partial<UserRow> = {}): UserRow => ({
  id: 7, name: '王小明', phone: '0912345678', role: 'customer', is_line_friend: true,
  suspended_at: null, suspend_reason: null, banned_until: null, ban_reason: null,
  token_version: 2, deleted_at: null, deletion_requested_at: null, ...o,
})

const SIGNUP = { lineUserId: 'U123', lineDisplayName: '小明' }

function setup(o: { session?: { userId: number, tokenVersion: number } | null, signup?: typeof SIGNUP | null, row?: UserRow | null, error?: unknown } = {}) {
  const fake = fakeDb(() => ({ data: o.row === undefined ? user() : o.row, error: o.error ?? null }))
  const readSession = vi.fn(async () => (o.session === undefined ? { userId: 7, tokenVersion: 2 } : o.session))
  const readSignup = vi.fn(async () => o.signup ?? null)
  vi.stubGlobal('useDb', () => fake.db)
  vi.stubGlobal('dbError', fakeDbError)
  vi.stubGlobal('createError', fakeCreateError)
  vi.stubGlobal('readSession', readSession)
  vi.stubGlobal('readSignup', readSignup)
  return { fake, readSession, event: { context: {} } as unknown as FakeEvent }
}

afterEach(() => vi.unstubAllGlobals())

describe('getAuth 登入狀態', () => {
  it('憑證和資料庫對得上：會員，只帶畫面和權限用得到的欄位', async () => {
    const { event, fake } = setup()
    expect(await getAuth(event)).toEqual({
      state: 'member',
      user: { id: 7, name: '王小明', phone: '0912345678', role: 'customer', is_line_friend: true, suspended_at: null, suspend_reason: null, banned_until: null, ban_reason: null },
    })
    expect(fake.queries[0]).toMatchObject({ table: 'users', op: 'select' })
  })

  it('角色不是 admin 的一律當顧客', async () => {
    const { event } = setup({ row: user({ role: 'superuser' }) })
    expect(await getAuth(event)).toMatchObject({ user: { role: 'customer' } })
  })

  it('管理者', async () => {
    const { event } = setup({ row: user({ role: 'admin' }) })
    expect(await getAuth(event)).toMatchObject({ user: { role: 'admin' } })
  })

  it('停權、禁約中還是會員（能登入，只是不能預約）', async () => {
    const { event } = setup({ row: user({ suspended_at: '2026-12-01T00:00:00Z', suspend_reason: '惡意預約', banned_until: '2027-01-01T00:00:00Z', ban_reason: 'unpaid' }) })
    expect(await getAuth(event)).toMatchObject({ state: 'member', user: { suspended_at: '2026-12-01T00:00:00Z', suspend_reason: '惡意預約', banned_until: '2027-01-01T00:00:00Z', ban_reason: 'unpaid' } })
  })

  it.each([
    ['token_version 不一樣（申請過刪除帳號，所有裝置登出）', user({ token_version: 3 })],
    ['帳號已刪除', user({ deleted_at: '2026-12-01T00:00:00Z' })],
    ['刪除申請中', user({ deletion_requested_at: '2026-12-01T00:00:00Z' })],
    ['姓名是空的（資料不完整）', user({ name: '' })],
    ['姓名是 null', user({ name: null })],
    ['電話是空的', user({ phone: '' })],
    ['資料庫找不到這個人', null],
  ])('%s：不算登入，是訪客', async (_label, row) => {
    const { event } = setup({ row })
    expect(await getAuth(event)).toEqual({ state: 'guest' })
  })

  it('憑證不算數、但有 LINE 登入的暫存身分：還沒完成第一次登入', async () => {
    const { event } = setup({ row: user({ token_version: 3 }), signup: SIGNUP })
    expect(await getAuth(event)).toEqual({ state: 'onboarding', line: SIGNUP })
  })

  it('沒有登入憑證、只有暫存身分：不查資料庫', async () => {
    const { event, fake } = setup({ session: null, signup: SIGNUP })
    expect(await getAuth(event)).toEqual({ state: 'onboarding', line: SIGNUP })
    expect(fake.queries).toEqual([])
  })

  it('什麼都沒有：訪客', async () => {
    const { event } = setup({ session: null })
    expect(await getAuth(event)).toEqual({ state: 'guest' })
  })

  it('同一個請求問很多次：只查一次資料庫', async () => {
    const { event, fake, readSession } = setup()
    await Promise.all([getAuth(event), getAuth(event), currentUserId(event)])
    expect(readSession).toHaveBeenCalledTimes(1)
    expect(fake.queries).toHaveLength(1)
  })

  it('查使用者時資料庫出錯：交給 dbError', async () => {
    const { event } = setup({ error: { message: 'boom' } })
    await expect(getAuth(event)).rejects.toMatchObject({ where: 'resolveAuth' })
  })
})

describe('currentUserId', () => {
  it('會員：回編號', async () => {
    expect(await currentUserId(setup().event)).toBe(7)
  })

  it.each([
    ['訪客', { session: null }],
    ['還沒完成第一次登入', { session: null, signup: SIGNUP }],
  ])('%s：null', async (_label, o) => {
    expect(await currentUserId(setup(o).event)).toBeNull()
  })
})

describe('requireMember、requireAdmin 權限', () => {
  it('訪客：401 UNAUTHENTICATED', async () => {
    const { event } = setup({ session: null })
    await expect(requireMember(event)).rejects.toMatchObject({ statusCode: 401, data: { code: 'UNAUTHENTICATED' } })
    await expect(requireAdmin(event)).rejects.toMatchObject({ statusCode: 401 })
  })

  it('還沒完成第一次登入：403 ONBOARDING_REQUIRED', async () => {
    const { event } = setup({ session: null, signup: SIGNUP })
    await expect(requireMember(event)).rejects.toMatchObject({ statusCode: 403, data: { code: 'ONBOARDING_REQUIRED' } })
  })

  it('顧客：可以用顧客的 API，後台 403 FORBIDDEN', async () => {
    const { event } = setup()
    await expect(requireMember(event)).resolves.toMatchObject({ id: 7 })
    await expect(requireAdmin(event)).rejects.toMatchObject({ statusCode: 403, data: { code: 'FORBIDDEN' } })
  })

  it('管理者：兩種都可以', async () => {
    const { event } = setup({ row: user({ role: 'admin' }) })
    await expect(requireMember(event)).resolves.toMatchObject({ role: 'admin' })
    await expect(requireAdmin(event)).resolves.toMatchObject({ role: 'admin' })
  })
})

