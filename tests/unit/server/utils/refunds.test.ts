import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QueryResult, TransferResult } from '../../../../server/utils/bank'
import {
  autoCheckStopped,
  checkAccount,
  CONFIRM_AFTER_MS,
  CONFIRM_GIVE_UP_MS,
  confirmRefund,
  PROCESSING_STALE_MS,
  sendRefund,
  shouldConfirm,
  type OpenRefund,
} from '../../../../server/utils/refunds'
import { fakeCreateError, fakeDb, fakeDbError, type DbResult } from '../../support/fakeDb'

// 退款（server/utils/refunds.ts）：什麼時候向銀行查、送出轉帳、逾時、向銀行查詢後的四種結果、退款帳戶檢查。
// 退款結果頁和排程共用的情境在 server/api/bookings/[id]/refund-check.post.test.ts。

const { transferMock, queryTransferMock } = vi.hoisted(() => ({
  transferMock: vi.fn<(input: { ref: string, bankCode: string, account: string, amount: number }) => Promise<TransferResult>>(),
  queryTransferMock: vi.fn<(ref: string) => Promise<QueryResult>>(),
}))
vi.mock('../../../../server/utils/bank', () => ({ transfer: transferMock, queryTransfer: queryTransferMock }))

const NOW = Date.parse('2026-12-21T06:00:00.000Z')
const MIN = 60e3

function setup(rpc: (fn: string, args: Record<string, unknown>) => DbResult = () => ({}), resolve: Parameters<typeof fakeDb>[0] = () => ({})) {
  const fake = fakeDb(resolve, rpc)
  vi.stubGlobal('useDb', () => fake.db)
  vi.stubGlobal('dbError', fakeDbError)
  vi.stubGlobal('createError', fakeCreateError)
  return fake
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  transferMock.mockReset()
  queryTransferMock.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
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

describe('sendRefund 送出退款轉帳', () => {
  it('轉帳成功：complete_refund 記下轉帳序號，退款成功', async () => {
    transferMock.mockResolvedValue({ kind: 'success', transferRef: 'MB0000000101' })
    const fake = setup()
    expect(await sendRefund(101, '012', '12345678901234', 300)).toBe('succeeded')
    expect(transferMock).toHaveBeenCalledWith({ ref: '101', bankCode: '012', account: '12345678901234', amount: 300 })
    expect(fake.rpcCalls).toEqual([{ fn: 'complete_refund', args: { p_refund_id: 101, p_transfer_ref: 'MB0000000101' } }])
  })

  it('銀行回帳號有誤：fail_refund，退款失敗（等顧客修改帳戶）', async () => {
    transferMock.mockResolvedValue({ kind: 'invalid_account' })
    const fake = setup()
    expect(await sendRefund(101, '012', '1234', 300)).toBe('failed')
    expect(fake.rpcCalls).toEqual([{ fn: 'fail_refund', args: { p_refund_id: 101, p_reason: 'invalid_account' } }])
  })

  it.each<[string, TransferResult]>([
    ['銀行沒回應（timeout）', { kind: 'timeout' }],
    ['序號已被查詢封住（rejected）', { kind: 'rejected' }],
  ])('%s：改成確認中，之後向銀行查', async (_label, result) => {
    transferMock.mockResolvedValue(result)
    const fake = setup()
    expect(await sendRefund(101, '012', '1234', 300)).toBe('confirming')
    expect(fake.rpcCalls).toEqual([{ fn: 'mark_refund_confirming', args: { p_refund_id: 101 } }])
  })

  it('轉帳丟出錯誤：也當成確認中（不知道錢有沒有轉出去），錯誤記在伺服器', async () => {
    const boom = new Error('ECONNRESET')
    transferMock.mockRejectedValue(boom)
    const fake = setup()
    expect(await sendRefund(101, '012', '1234', 300)).toBe('confirming')
    expect(fake.rpcCalls.map(c => c.fn)).toEqual(['mark_refund_confirming'])
    expect(console.error).toHaveBeenCalledWith('[refund] transfer', 101, boom)
  })

  it('轉帳超過 15 秒沒回：不等了，改成確認中；之後才回的成功不會再寫一次', async () => {
    let finish!: (r: TransferResult) => void
    transferMock.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const fake = setup()
    const done = sendRefund(101, '012', '1234', 300)
    await vi.advanceTimersByTimeAsync(14_999)
    expect(fake.rpcCalls).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(await done).toBe('confirming')
    finish({ kind: 'success', transferRef: 'MB0000000101' })
    await vi.runAllTimersAsync()
    expect(fake.rpcCalls.map(c => c.fn)).toEqual(['mark_refund_confirming'])
  })

  it('逾時之後轉帳才丟錯：接住，不會變成沒處理的錯誤', async () => {
    let fail!: (e: unknown) => void
    transferMock.mockReturnValue(new Promise((_resolve, reject) => { fail = reject }))
    setup()
    const done = sendRefund(101, '012', '1234', 300)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(await done).toBe('confirming')
    fail(new Error('late failure'))
    await vi.runAllTimersAsync()
    expect(console.error).toHaveBeenCalledWith('[refund] transfer', 101, expect.objectContaining({ message: 'late failure' }))
  })

  it('15 秒內就有結果：計時器清掉，不會留著', async () => {
    transferMock.mockResolvedValue({ kind: 'success', transferRef: 'MB1' })
    setup()
    await sendRefund(101, '012', '1234', 300)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each<[TransferResult, string]>([
    [{ kind: 'success', transferRef: 'MB1' }, 'complete_refund'],
    [{ kind: 'invalid_account' }, 'fail_refund'],
    [{ kind: 'timeout' }, 'mark_refund_confirming'],
  ])('寫回 %j 時資料庫出錯：交給 dbError', async (result, fn) => {
    transferMock.mockResolvedValue(result)
    setup(() => ({ error: { message: 'boom' } }))
    await expect(sendRefund(101, '012', '1234', 300)).rejects.toMatchObject({ where: fn })
  })
})

describe('autoCheckStopped 確認中滿 30 分鐘就不再自動查', () => {
  const since = (ms: number) => new Date(NOW - ms).toISOString()

  it('剛好滿 30 分鐘：停止', () => {
    expect(autoCheckStopped({ status: 'confirming', confirming_since: since(30 * MIN) }, NOW)).toBe(true)
  })

  it('差 1 毫秒滿 30 分鐘：還會查', () => {
    expect(autoCheckStopped({ status: 'confirming', confirming_since: since(30 * MIN - 1) }, NOW)).toBe(false)
  })

  it('沒有 confirming_since：不算停止', () => {
    expect(autoCheckStopped({ status: 'confirming', confirming_since: null }, NOW)).toBe(false)
  })

  it.each(['processing', 'succeeded', 'failed'])('狀態是 %s：不算停止', (status) => {
    expect(autoCheckStopped({ status, confirming_since: since(60 * MIN) }, NOW)).toBe(false)
  })

  it('沒帶現在時間：用目前時間', () => {
    expect(autoCheckStopped({ status: 'confirming', confirming_since: since(30 * MIN) })).toBe(true)
  })
})

describe('confirmRefund 向銀行查詢退款結果', () => {
  const confirming = (overrides: Partial<OpenRefund> = {}): OpenRefund => ({
    id: 101, status: 'confirming', amount: 300, created_at: new Date(NOW - 10 * MIN).toISOString(), confirming_since: new Date(NOW - MIN).toISOString(), ...overrides,
  })
  const account = () => ({ data: { bank_code: '012', account_no: '12345678901234' } })

  it('銀行沒回覆：只記下查過的時間，維持確認中', async () => {
    queryTransferMock.mockResolvedValue({ kind: 'no_answer' })
    const fake = setup()
    expect(await confirmRefund(confirming())).toBe('waiting')
    expect(queryTransferMock).toHaveBeenCalledWith('101')
    expect(fake.rpcCalls).toEqual([{ fn: 'touch_refund_check', args: { p_refund_id: 101 } }])
  })

  it('已轉出：退款成功；後台重新查詢時帶管理者編號（同一交易寫操作紀錄）', async () => {
    queryTransferMock.mockResolvedValue({ kind: 'transferred', transferRef: 'MB9' })
    const fake = setup()
    expect(await confirmRefund(confirming(), 7)).toBe('changed')
    expect(fake.rpcCalls).toEqual([{ fn: 'complete_refund', args: { p_refund_id: 101, p_transfer_ref: 'MB9', p_admin_id: 7 } }])
  })

  it('已轉出但另一個請求先寫好了（INVALID_STATE）：當成已處理，不報錯', async () => {
    queryTransferMock.mockResolvedValue({ kind: 'transferred', transferRef: 'MB9' })
    setup(() => ({ error: { message: 'INVALID_STATE' } }))
    expect(await confirmRefund(confirming())).toBe('changed')
  })

  it('已轉出、寫回時其他錯誤：交給 dbError', async () => {
    queryTransferMock.mockResolvedValue({ kind: 'transferred', transferRef: 'MB9' })
    setup(() => ({ error: { message: 'boom' } }))
    await expect(confirmRefund(confirming())).rejects.toMatchObject({ where: 'complete_refund' })
  })

  it('帳號有誤：退款失敗，排程查的不帶管理者', async () => {
    queryTransferMock.mockResolvedValue({ kind: 'invalid_account' })
    const fake = setup()
    expect(await confirmRefund(confirming())).toBe('changed')
    expect(fake.rpcCalls).toEqual([{ fn: 'fail_refund', args: { p_refund_id: 101, p_reason: 'invalid_account', p_admin_id: undefined } }])
  })

  it('沒轉出去：舊的記為失敗、建立新的一筆，用同一個帳戶、同一個金額再轉', async () => {
    queryTransferMock.mockResolvedValue({ kind: 'not_transferred' })
    transferMock.mockResolvedValue({ kind: 'success', transferRef: 'MB10' })
    const fake = setup(fn => (fn === 'retry_refund' ? { data: 102 } : {}), account)
    expect(await confirmRefund(confirming())).toBe('changed')
    expect(fake.queries[0]).toMatchObject({ table: 'refunds', op: 'select' })
    expect(fake.rpcCalls).toEqual([
      { fn: 'retry_refund', args: { p_refund_id: 101, p_admin_id: undefined } },
      { fn: 'complete_refund', args: { p_refund_id: 102, p_transfer_ref: 'MB10' } },
    ])
    expect(transferMock).toHaveBeenCalledWith({ ref: '102', bankCode: '012', account: '12345678901234', amount: 300 })
  })

  it('沒轉出去、已經重轉 3 次（retry_refund 回 null）：不再轉，等顧客修改帳戶', async () => {
    queryTransferMock.mockResolvedValue({ kind: 'not_transferred' })
    const fake = setup(fn => (fn === 'retry_refund' ? { data: null } : {}), account)
    expect(await confirmRefund(confirming())).toBe('changed')
    expect(transferMock).not.toHaveBeenCalled()
    expect(fake.rpcCalls.map(c => c.fn)).toEqual(['retry_refund'])
  })

  it('沒轉出去、帳號已經被清掉：不再轉', async () => {
    queryTransferMock.mockResolvedValue({ kind: 'not_transferred' })
    setup(fn => (fn === 'retry_refund' ? { data: 102 } : {}), () => ({ data: { bank_code: '012', account_no: null } }))
    expect(await confirmRefund(confirming())).toBe('changed')
    expect(transferMock).not.toHaveBeenCalled()
  })

  it('沒轉出去、另一個請求先重轉了（INVALID_STATE）：結束，不轉第二次', async () => {
    queryTransferMock.mockResolvedValue({ kind: 'not_transferred' })
    setup(fn => (fn === 'retry_refund' ? { error: { message: 'INVALID_STATE' } } : {}), account)
    expect(await confirmRefund(confirming())).toBe('changed')
    expect(transferMock).not.toHaveBeenCalled()
  })

  it('沒轉出去、讀帳戶失敗：交給 dbError，不重轉', async () => {
    queryTransferMock.mockResolvedValue({ kind: 'not_transferred' })
    const fake = setup(undefined, () => ({ error: { message: 'boom' } }))
    await expect(confirmRefund(confirming())).rejects.toMatchObject({ where: 'refund.account' })
    expect(fake.rpcCalls).toEqual([])
  })

  it('卡在處理中：先改成確認中，同一輪接著查', async () => {
    queryTransferMock.mockResolvedValue({ kind: 'no_answer' })
    const fake = setup()
    expect(await confirmRefund(confirming({ status: 'processing', confirming_since: null }))).toBe('waiting')
    expect(fake.rpcCalls.map(c => c.fn)).toEqual(['mark_refund_confirming', 'touch_refund_check'])
  })

  it('卡在處理中、改成確認中失敗：交給 dbError，不查銀行', async () => {
    setup(() => ({ error: { message: 'boom' } }))
    await expect(confirmRefund(confirming({ status: 'processing' }))).rejects.toMatchObject({ where: 'mark_refund_confirming' })
    expect(queryTransferMock).not.toHaveBeenCalled()
  })
})

describe('checkAccount 退款帳戶（繞過畫面直接送也要擋）', () => {
  const bank = { code: '012', name: '台北富邦', account_lengths: [14] }

  function withBank(row: unknown, error: unknown = null) {
    return setup(undefined, () => ({ data: row, error }))
  }

  it('正確的帳戶：回傳整理過的帳號和遮罩', async () => {
    const fake = withBank(bank)
    expect(await checkAccount({ bank_code: '012', account_no: '1234-5678 901234' }))
      .toEqual({ bankCode: '012', account: '12345678901234', masked: '123＊＊＊＊＊＊01234' })
    expect(fake.queries[0]).toMatchObject({ table: 'banks', op: 'select' })
  })

  it.each([
    ['沒有內容', undefined],
    ['沒帶銀行', { account_no: '12345678901234' }],
    ['帳號不是文字', { bank_code: '012', account_no: 12345678901234 }],
  ])('%s：請填寫退款的銀行和帳號', async (_label, body) => {
    withBank(bank)
    await expect(checkAccount(body)).rejects.toMatchObject({ statusCode: 422, data: { code: 'INVALID_BANK_ACCOUNT', message: '請填寫退款的銀行和帳號。' } })
  })

  it('查無此銀行（或已停用）', async () => {
    withBank(null)
    await expect(checkAccount({ bank_code: '999', account_no: '12345678901234' })).rejects.toMatchObject({ data: { message: '查無此銀行代號。' } })
  })

  it('帳號有數字以外的字', async () => {
    withBank(bank)
    await expect(checkAccount({ bank_code: '012', account_no: '1234abcd901234' })).rejects.toMatchObject({ data: { message: '帳號只能是數字。' } })
  })

  it('位數不對：說出這家銀行要幾碼、填了幾碼', async () => {
    withBank(bank)
    await expect(checkAccount({ bank_code: '012', account_no: '1234567890123' }))
      .rejects.toMatchObject({ data: { message: '台北富邦的帳號是 14 碼，你填了 13 碼。' } })
  })

  it('位數表裡沒有的銀行：10～14 碼都可以', async () => {
    withBank({ code: '700', name: '中華郵政', account_lengths: [] })
    await expect(checkAccount({ bank_code: '700', account_no: '1234567890' })).resolves.toMatchObject({ account: '1234567890' })
    await expect(checkAccount({ bank_code: '700', account_no: '123456789' }))
      .rejects.toMatchObject({ data: { message: '中華郵政的帳號是 10～14 碼，你填了 9 碼。' } })
  })

  it('查銀行時資料庫出錯：交給 dbError', async () => {
    withBank(null, { message: 'boom' })
    await expect(checkAccount({ bank_code: '012', account_no: '12345678901234' })).rejects.toMatchObject({ where: 'refund.bank' })
  })
})
