import { afterEach, describe, expect, it, vi } from 'vitest'
import { completeLogin } from '../../../../server/utils/login'
import { fakeDb, fakeDbError } from '../../support/fakeDb'

// 確認是哪個 LINE 使用者之後（server/utils/login.ts）：還沒註冊的去註冊頁，老顧客直接登入。

type FakeEvent = Parameters<typeof completeLogin>[0]
const LINE = { userId: 'U-b', displayName: '小美' }

function setup(row: Record<string, unknown> | null) {
  const cookies = { setSession: vi.fn(), clearLoginCookie: vi.fn(), setSignup: vi.fn(), clearSignup: vi.fn() }
  const fake = fakeDb(q => ({ data: q.op === 'select' ? row : null }))
  for (const [name, fn] of Object.entries({ ...cookies, useDb: () => fake.db, dbError: fakeDbError, syncLineFriend: vi.fn() })) vi.stubGlobal(name, fn)
  return cookies
}

describe('completeLogin', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it.each([
    ['沒有帳號', null],
    ['資料沒填完', { id: 7, name: null, phone: null, token_version: 0, deletion_requested_at: null, is_line_friend: false }],
  ])('%s：去註冊頁，並清掉這個瀏覽器原本登入的另一個帳號', async (_, row) => {
    const c = setup(row)
    expect(await completeLogin({} as FakeEvent, LINE, '/my/bookings')).toBe('/welcome?redirect=%2Fmy%2Fbookings')
    expect(c.clearLoginCookie).toHaveBeenCalledOnce()
    expect(c.setSignup).toHaveBeenCalledWith({}, { lineUserId: 'U-b', lineDisplayName: '小美' })
    expect(c.setSession).not.toHaveBeenCalled()
  })

  it('老顧客：直接登入，回原本的頁面', async () => {
    const c = setup({ id: 7, name: '陳小美', phone: '0912345678', token_version: 3, deletion_requested_at: null, is_line_friend: true })
    expect(await completeLogin({} as FakeEvent, LINE, '/my/bookings')).toBe('/my/bookings')
    expect(c.setSession).toHaveBeenCalledWith({}, { userId: 7, tokenVersion: 3 })
    expect(c.clearSignup).toHaveBeenCalledOnce()
    expect(c.setSignup).not.toHaveBeenCalled()
  })
})
