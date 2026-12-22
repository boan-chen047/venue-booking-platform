import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MOCK_BANK_CODE, mockBankOutcome } from '../../../../server/utils/bank'

// 模擬銀行的測試帳號（11/26 決定）：只有台北富邦 012 的 4 個固定帳號會出現特殊結果，其他一律成功
describe('mockBankOutcome：模擬銀行看帳號決定轉帳結果', () => {
  it.each([
    ['123456789000', 'invalid_account'],
    ['123456789997', 'never_transferred'],
    ['123456789998', 'second_try'],
    ['123456789999', 'timeout_transferred'],
    ['123456789012', 'success'],
  ])('台北富邦 012 的 %s → %s', (account, outcome) => {
    expect(mockBankOutcome(MOCK_BANK_CODE, account)).toBe(outcome)
  })

  it('別家銀行就算帳號尾數一樣，也一律成功（顧客隨便填不會剛好碰到失敗）', () => {
    expect(mockBankOutcome('007', '12345678000')).toBe('success')
    expect(mockBankOutcome('822', '123456789999')).toBe('success')
  })

  it('台北富邦的其他帳號，尾數是 000 也成功：只認完整的測試帳號', () => {
    expect(mockBankOutcome(MOCK_BANK_CODE, '987654321000')).toBe('success')
  })
})

// ── 轉帳與查詢「先寫先贏」（12/07 ACID 檢查 F10、F11；兩位第 3 輪要求補測） ──
// 模擬銀行的表用記憶體假裝：序號（ref）是主鍵，重複寫入回 23505。
// beforeInsert 讓另一邊「剛好在這一刻先寫進去」，重現兩邊都讀到「沒有這個序號」、再同時寫的競爭。
type Row = { ref: string, status: string, account_hash?: string | null }

function fakeBank() {
  const rows = new Map<string, Row>()
  let beforeInsert: ((row: Row) => void) | null = null
  const db = {
    from: () => {
      const filters: [string, unknown][] = []
      let inList: [string, unknown[]] | null = null
      let counting = false
      const matches = () => [...rows.values()].filter(r =>
        filters.every(([k, v]) => (r as Record<string, unknown>)[k] === v) && (!inList || inList[1].includes((r as Record<string, unknown>)[inList[0]])))
      const builder = {
        select: (_cols: string, opts?: { count?: string }) => { counting = !!opts?.count; return builder },
        eq: (k: string, v: unknown) => { filters.push([k, v]); return builder },
        in: (k: string, v: unknown[]) => { inList = [k, v]; return builder },
        maybeSingle: async () => ({ data: matches()[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => void) => resolve(counting ? { count: matches().length, error: null } : { data: matches(), error: null }),
        insert: async (row: Row) => {
          const hook = beforeInsert
          beforeInsert = null
          hook?.(row)
          if (rows.has(row.ref)) return { error: { code: '23505', message: 'duplicate key' } }
          rows.set(row.ref, row)
          return { error: null }
        },
      }
      return builder
    },
  }
  return { db, rows, setBeforeInsert: (f: (row: Row) => void) => { beforeInsert = f } }
}

describe('模擬銀行：轉帳和查詢同一個序號，只會有一個結果', () => {
  let bank: ReturnType<typeof fakeBank>
  let transfer: typeof import('../../../../server/utils/bank').transfer
  let queryTransfer: typeof import('../../../../server/utils/bank').queryTransfer

  beforeEach(async () => {
    bank = fakeBank()
    vi.stubGlobal('useDb', () => bank.db)
    vi.stubGlobal('testDoubles', () => undefined)
    vi.stubGlobal('dbError', (where: string, error: unknown) => {
      throw new Error(`${where}: ${JSON.stringify(error)}`)
    })
    ;({ transfer, queryTransfer } = await import('../../../../server/utils/bank'))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const send = (ref: string, account = '123456789012') => transfer({ ref, bankCode: MOCK_BANK_CODE, account, amount: 300 })

  it('查詢先到：序號被封住，之後原本的轉帳到了也不轉', async () => {
    expect(await queryTransfer('1')).toEqual({ kind: 'not_transferred' })
    expect(await send('1')).toEqual({ kind: 'rejected' })
    expect(bank.rows.get('1')?.status).toBe('rejected')
  })

  it('轉帳先到：查詢查到已轉出，不會判成沒轉出去而換序號重轉', async () => {
    expect(await send('2')).toMatchObject({ kind: 'success' })
    expect(await queryTransfer('2')).toMatchObject({ kind: 'transferred' })
  })

  it('兩邊都讀到「沒有這個序號」，查詢先寫進去：轉帳照查詢的結果回 rejected，不轉', async () => {
    bank.setBeforeInsert(() => bank.rows.set('3', { ref: '3', status: 'rejected' }))
    expect(await send('3')).toEqual({ kind: 'rejected' })
    expect(bank.rows.get('3')?.status).toBe('rejected')
  })

  it('兩邊都讀到「沒有這個序號」，轉帳先寫進去：查詢照轉帳的結果回已轉出', async () => {
    bank.setBeforeInsert(() => bank.rows.set('4', { ref: '4', status: 'transferred' }))
    expect(await queryTransfer('4')).toMatchObject({ kind: 'transferred' })
    expect(bank.rows.get('4')?.status).toBe('transferred')
  })

  it('帳號有誤的結果會存下來，之後查詢查到帳號有誤（不會誤走自動重轉）', async () => {
    expect(await send('5', '123456789000')).toEqual({ kind: 'invalid_account' })
    expect(await queryTransfer('5')).toEqual({ kind: 'invalid_account' })
  })

  it('被查詢封住的序號不算「這個帳戶轉過」：再轉一次就成功的帳號，換新序號第一次仍是沒轉出去', async () => {
    expect(await queryTransfer('6')).toEqual({ kind: 'not_transferred' })
    expect(await send('7', '123456789998')).toEqual({ kind: 'timeout' })
    expect(bank.rows.get('7')?.status).toBe('not_transferred')
    expect(await send('8', '123456789998')).toMatchObject({ kind: 'success' })
  })
})
