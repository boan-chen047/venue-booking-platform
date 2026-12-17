// 退款轉帳要用的銀行。現在接的是自建的模擬銀行（功能清單第 3 題）；之後換成真的銀行 API，只改這個檔。
//
// 模擬銀行直接在後端程式裡呼叫，不另外開 /api/mock-bank 網址（11/16 決定，11/26 需求方確認）。
// 為什麼：正式站上開一個不用登入就能「轉帳」的網址不安全；Vercel 的函式自己呼叫自己的網址還要多等一次。
// 呼叫的方式還是照外部銀行設計：轉帳帶序號（退款編號）、可能逾時、逾時後用同一個序號查詢結果。
//
// 用「台北富邦 012 的幾個固定帳號」決定結果（11/26 需求方決定；原本是任何銀行看帳號末 3 碼），每種結果都能穩定重現。
// 只有下面這幾個帳號會出現特殊結果，其他銀行、其他帳號一律成功，顧客隨便填的帳號不會剛好碰到失敗。
// 998「再轉一次就成功」、997「每次都沒轉出去」是 11/16 實作時加的，11/26 需求方確認保留：
// 照 11/07 的規則，998 每次都逾時，就看不到 C4 R3 的「沒轉出去 → 自動重轉 → 成功」。
import { createHash } from 'node:crypto'

export type TransferResult =
  | { kind: 'success', transferRef: string }
  | { kind: 'invalid_account' }
  | { kind: 'timeout' } // 沒收到回應：不知道錢有沒有轉出去，要用 queryTransfer 確認
  | { kind: 'rejected' } // 這個序號已經被查詢封住（查詢時銀行還沒收到它）：不轉，交給查詢那邊重轉（12/07 ACID 檢查 F10）

export type QueryResult =
  | { kind: 'transferred', transferRef: string }
  | { kind: 'not_transferred' } // 確定沒轉出去（包含查詢時還沒收到、被封住的序號）：可以換新序號重轉
  | { kind: 'invalid_account' } // 轉帳時銀行回了帳號有誤（F11：結果有存，寫回前中斷也查得到）
  | { kind: 'no_answer' } // 銀行沒有回覆：還是不知道結果，維持確認中、下次再查（02 圖 9B 的「查不到」）

/**
 * 模擬銀行存的結果（mock_bank_transfers.status，migration 021）：
 *   transferred 已轉出；not_transferred 收到了但沒轉出去；invalid_account 帳號有誤；rejected 查詢時還沒收到、被封住
 * transferred 欄位照舊代表「已轉出」，跟 status 一致（資料庫有檢查）
 */
type BankStatus = 'transferred' | 'not_transferred' | 'invalid_account' | 'rejected'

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

/**
 * 轉帳。ref 是我們的序號（退款編號）：同一個序號只會有一個結果，重送拿到的是第一次的結果。
 * 序號是主鍵，「先寫先贏」：轉帳和查詢（被封住）同時寫同一個序號時，只有一個寫得進去，輸的那邊照贏的結果（F10）
 */
export async function transfer(input: { ref: string, bankCode: string, account: string, amount: number }): Promise<TransferResult> {
  const db = useDb()
  const existing = await readTransfer(input.ref)
  if (existing) return transferResult(input.ref, existing, false)

  const outcome = mockBankOutcome(input.bankCode, input.account)
  const tail = input.account.slice(-3)
  const hash = accountHash(input.account)
  let status: BankStatus = 'transferred'
  let timeout = false
  if (outcome === 'invalid_account') {
    status = 'invalid_account'
  }
  else if (outcome === 'never_transferred') {
    status = 'not_transferred'
    timeout = true
  }
  else if (outcome === 'second_try') {
    // 這個帳戶以前真的轉過帳（第一次沒轉出去）→ 這次成功。被查詢封住、帳號有誤的不算轉過
    const { count, error } = await db.from('mock_bank_transfers').select('ref', { count: 'exact', head: true })
      .eq('account_hash', hash).in('status', ['transferred', 'not_transferred'])
    if (error) dbError('bank.transfer.seen', error)
    status = (count ?? 0) > 0 ? 'transferred' : 'not_transferred'
    timeout = status !== 'transferred'
  }
  else if (outcome === 'timeout_transferred') {
    timeout = true
  }

  const { error } = await db.from('mock_bank_transfers').insert({
    ref: input.ref, account_hash: hash, account_tail: tail, amount: input.amount, status, transferred: status === 'transferred',
  })
  if (error && error.code !== '23505') dbError('bank.transfer.write', error)
  if (error) {
    // 被另一個請求（另一次轉帳，或查詢的封住）搶先寫了：照它的結果
    const winner = await readTransfer(input.ref)
    if (!winner) dbError('bank.transfer.reread', error)
    return transferResult(input.ref, winner, false)
  }
  return transferResult(input.ref, status, timeout)
}

/**
 * 查詢一筆轉帳的結果。用我們送出的序號查，因為逾時的時候拿不到銀行的轉帳編號。
 * 銀行還沒有這個序號（轉帳請求還沒到、或根本沒送出）：先寫一筆「封住」（rejected），之後同一個序號的轉帳就不會轉，
 * 才能確定它不會轉出去、可以換新序號重轉（F10，兩人第 1、2 輪：以前直接回「沒轉出去」，原本的轉帳晚到還是會轉，退兩次）。
 * 封住和轉帳同時寫時，主鍵讓只有一個寫得進去，輸的那邊重讀照贏的結果回
 */
export async function queryTransfer(ref: string): Promise<QueryResult> {
  // 模擬銀行查詢一定有結果；BDD 要測「銀行一直沒有回覆」時，用開發模式的測試替身指定（正式環境沒有作用）
  if (testDoubles()?.bankNoAnswer.has(ref)) return { kind: 'no_answer' }
  let status = await readTransfer(ref)
  if (!status) {
    const { error } = await useDb().from('mock_bank_transfers').insert({ ref, status: 'rejected', transferred: false })
    if (error && error.code !== '23505') dbError('bank.query.reject', error)
    status = error ? await readTransfer(ref) : 'rejected'
    if (!status) dbError('bank.query.reread', error!)
  }
  if (status === 'transferred') return { kind: 'transferred', transferRef: transferRef(ref) }
  if (status === 'invalid_account') return { kind: 'invalid_account' }
  return { kind: 'not_transferred' }
}

/** 讀一個序號的結果；沒有這個序號回 null */
async function readTransfer(ref: string): Promise<BankStatus | null> {
  const { data, error } = await useDb().from('mock_bank_transfers').select('status').eq('ref', ref).maybeSingle()
  if (error) dbError('bank.read', error)
  return (data?.status as BankStatus | undefined) ?? null
}

/** 銀行的結果換成轉帳的回覆。timeout：這次沒等到回應（已轉出也只知道逾時，要用查詢確認） */
function transferResult(ref: string, status: BankStatus, timeout: boolean): TransferResult {
  if (status === 'rejected') return { kind: 'rejected' }
  if (status === 'invalid_account') return { kind: 'invalid_account' }
  if (status === 'transferred' && !timeout) return { kind: 'success', transferRef: transferRef(ref) }
  return { kind: 'timeout' }
}
