// 退款轉帳要用的銀行。現在接的是自建的模擬銀行（功能清單第 3 題）；之後換成真的銀行 API，只改這個檔。
//
// 模擬銀行直接在後端程式裡呼叫，不另外開 /api/mock-bank 網址（11/16 決定，11/26 你確認）。
// 為什麼：正式站上開一個不用登入就能「轉帳」的網址不安全；Vercel 的函式自己呼叫自己的網址還要多等一次。
// 呼叫的方式還是照外部銀行設計：轉帳帶序號（退款編號）、可能逾時、逾時後用同一個序號查詢結果。
//
// 用「台北富邦 012 的幾個固定帳號」決定結果（11/26 你決定；原本是任何銀行看帳號末 3 碼），每種結果都能穩定重現。
// 只有下面這幾個帳號會出現特殊結果，其他銀行、其他帳號一律成功，顧客隨便填的帳號不會剛好碰到失敗。
// 998「再轉一次就成功」、997「每次都沒轉出去」是 11/16 實作時加的，11/26 你確認保留：
// 照 11/07 的規則，998 每次都逾時，就看不到 C4 R3 的「沒轉出去 → 自動重轉 → 成功」。
import { createHash } from 'node:crypto'

export type TransferResult =
  | { kind: 'success', transferRef: string }
  | { kind: 'invalid_account' }
  | { kind: 'timeout' } // 沒收到回應：不知道錢有沒有轉出去，要用 queryTransfer 確認

export type QueryResult =
  | { kind: 'transferred', transferRef: string }
  | { kind: 'not_transferred' }
  | { kind: 'no_answer' } // 銀行沒有回覆：還是不知道結果，維持確認中、下次再查（02 圖 9B 的「查不到」）

const transferRef = (ref: string) => `MB${ref.padStart(10, '0')}`

/** 帳號的雜湊值：模擬銀行用來判斷「這個帳號以前轉過沒有」，模擬銀行自己的表不存完整帳號 */
function accountHash(account: string): string {
  return createHash('sha256').update(account).digest('hex')
}

/** 模擬銀行看哪一家銀行的帳號（台北富邦） */
export const MOCK_BANK_CODE = '012'

/** 模擬銀行的測試帳號：台北富邦 012 的這 4 個帳號會出現特殊結果（12 碼，跟台北富邦的位數一樣，畫面的位數檢查擋不到） */
export const MOCK_BANK_TEST_ACCOUNTS = {
  /** 回覆帳號有誤：退款失敗，請顧客修改帳戶 */
  '123456789000': 'invalid_account',
  /** 逾時，查詢結果是沒轉出去；每次重轉都一樣（用來看「重轉 3 次都沒成功」） */
  '123456789997': 'never_transferred',
  /** 逾時，查詢結果是沒轉出去；同一個帳戶再轉一次就成功 */
  '123456789998': 'second_try',
  /** 逾時，查詢結果是已轉出 */
  '123456789999': 'timeout_transferred',
} as const

export type MockBankOutcome = (typeof MOCK_BANK_TEST_ACCOUNTS)[keyof typeof MOCK_BANK_TEST_ACCOUNTS] | 'success'

/** 這個銀行帳號在模擬銀行會得到什麼結果。只有台北富邦 012 的測試帳號會出現特殊結果 */
export function mockBankOutcome(bankCode: string, account: string): MockBankOutcome {
  if (bankCode !== MOCK_BANK_CODE) return 'success'
  return MOCK_BANK_TEST_ACCOUNTS[account as keyof typeof MOCK_BANK_TEST_ACCOUNTS] ?? 'success'
}

/** 轉帳。ref 是我們的序號（退款編號）：同一個序號只會轉一次，重送拿到的是第一次的結果 */
export async function transfer(input: { ref: string, bankCode: string, account: string, amount: number }): Promise<TransferResult> {
  const db = useDb()
  const { data: existing, error: readError } = await db.from('mock_bank_transfers').select('transferred').eq('ref', input.ref).maybeSingle()
  if (readError) dbError('bank.transfer.read', readError)
  if (existing) return existing.transferred ? { kind: 'success', transferRef: transferRef(input.ref) } : { kind: 'timeout' }

  const outcome = mockBankOutcome(input.bankCode, input.account)
  if (outcome === 'invalid_account') return { kind: 'invalid_account' }

  const tail = input.account.slice(-3)
  const hash = accountHash(input.account)
  let transferred = true
  let timeout = false
  if (outcome === 'never_transferred') {
    transferred = false
    timeout = true
  }
  else if (outcome === 'second_try') {
    // 這個帳戶以前轉過（第一次沒轉出去）→ 這次成功
    const { count, error } = await db.from('mock_bank_transfers').select('ref', { count: 'exact', head: true }).eq('account_hash', hash)
    if (error) dbError('bank.transfer.seen', error)
    transferred = (count ?? 0) > 0
    timeout = !transferred
  }
  else if (outcome === 'timeout_transferred') {
    timeout = true
  }

  // 主鍵是序號：兩個請求同時送同一個序號，只有一個寫得進去，錢不會轉兩次
  const { error } = await db.from('mock_bank_transfers').insert({
    ref: input.ref, account_hash: hash, account_tail: tail, amount: input.amount, transferred,
  })
  if (error && error.code !== '23505') dbError('bank.transfer.write', error)
  if (error) return transfer(input) // 被另一個請求搶先寫了：照它的結果

  return timeout ? { kind: 'timeout' } : { kind: 'success', transferRef: transferRef(input.ref) }
}

/** 查詢一筆轉帳的結果。用我們送出的序號查，因為逾時的時候拿不到銀行的轉帳編號 */
export async function queryTransfer(ref: string): Promise<QueryResult> {
  // 模擬銀行查詢一定有結果；BDD 要測「銀行一直沒有回覆」時，用開發模式的測試替身指定（正式環境沒有作用）
  if (testDoubles()?.bankNoAnswer.has(ref)) return { kind: 'no_answer' }
  const { data, error } = await useDb().from('mock_bank_transfers').select('transferred').eq('ref', ref).maybeSingle()
  if (error) dbError('bank.query', error)
  // 銀行沒有這個序號＝沒收到這筆轉帳
  return data?.transferred ? { kind: 'transferred', transferRef: transferRef(ref) } : { kind: 'not_transferred' }
}
