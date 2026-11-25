import { randomBytes } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { canCancelPaid } from '#shared/utils/slot'
import { decryptAccount, encryptAccount } from '../../server/utils/accountCrypto'
import { CONFIRM_AFTER_MS, CONFIRM_GIVE_UP_MS, PROCESSING_STALE_MS, shouldConfirm } from '../../server/utils/refunds'

// 台北時間的某一刻
const at = (date: string, time: string) => new Date(`${date}T${time}+08:00`)

describe('canCancelPaid 已付款的預約能不能取消（C2 R2）', () => {
  it('11/06 取消 11/10 18:00 → 可以', () => {
    expect(canCancelPaid('2026-11-10', 18, at('2026-11-06', '14:00:00'))).toBe(true)
  })
  it('11/10 17:45:00 → 可以（剛好 15 分鐘整）', () => {
    expect(canCancelPaid('2026-11-10', 18, at('2026-11-10', '17:45:00'))).toBe(true)
  })
  it('11/10 17:45:01 → 不行', () => {
    expect(canCancelPaid('2026-11-10', 18, at('2026-11-10', '17:45:01'))).toBe(false)
  })
  it('已經開場 → 不行', () => {
    expect(canCancelPaid('2026-11-10', 18, at('2026-11-10', '18:20:00'))).toBe(false)
  })
})

describe('退款帳號加密（AES-256-GCM）', () => {
  beforeAll(() => {
    process.env.BANK_ACCOUNT_KEY = randomBytes(32).toString('base64') // 測試用的隨機金鑰，跑完就丟
  })

  it('加密後解得回來，存的不是明碼', () => {
    const stored = encryptAccount('123456789012')
    expect(stored.startsWith('\\x')).toBe(true)
    expect(stored).not.toContain('123456789012')
    expect(decryptAccount(stored)).toBe('123456789012')
  })

  it('同一個帳號每次加密的結果都不一樣（隨機數）', () => {
    expect(encryptAccount('123456789012')).not.toBe(encryptAccount('123456789012'))
  })

  it('密文被改過就解不開', () => {
    const stored = encryptAccount('123456789012')
    const last = stored.at(-1) === '0' ? '1' : '0'
    expect(() => decryptAccount(stored.slice(0, -1) + last)).toThrow()
  })
})

describe('shouldConfirm 什麼時候向銀行查詢退款結果', () => {
  const now = Date.parse('2026-11-16T06:00:00Z')
  const ago = (ms: number) => new Date(now - ms).toISOString()
  const refund = (status: string, created: number, confirming: number | null) => ({
    id: 1, status, amount: 300, created_at: ago(created), confirming_since: confirming === null ? null : ago(confirming),
  })

  it('確認中、剛逾時 → 先等一下，銀行可能還在處理', () => {
    expect(shouldConfirm(refund('confirming', 1000, 1000), now)).toBe(false)
  })
  it('確認中超過 5 秒 → 查', () => {
    expect(shouldConfirm(refund('confirming', CONFIRM_AFTER_MS, CONFIRM_AFTER_MS), now)).toBe(true)
  })
  it('確認中滿 30 分鐘 → 不再自動查，等管理者重新查詢', () => {
    expect(shouldConfirm(refund('confirming', CONFIRM_GIVE_UP_MS, CONFIRM_GIVE_UP_MS), now)).toBe(false)
  })
  it('處理中未滿 2 分鐘 → 還在轉帳，不查', () => {
    expect(shouldConfirm(refund('processing', PROCESSING_STALE_MS - 1000, null), now)).toBe(false)
  })
  it('處理中滿 2 分鐘 → 轉帳途中中斷了，查', () => {
    expect(shouldConfirm(refund('processing', PROCESSING_STALE_MS, null), now)).toBe(true)
  })
  it('已經成功或失敗 → 不查', () => {
    expect(shouldConfirm(refund('succeeded', 60e3, 60e3), now)).toBe(false)
    expect(shouldConfirm(refund('failed', 60e3, 60e3), now)).toBe(false)
  })
})
