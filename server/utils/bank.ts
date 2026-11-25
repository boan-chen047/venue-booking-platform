// 退款轉帳要用的銀行。現在接的是自建的模擬銀行（功能清單第 3 題）；之後換成真的銀行 API，只改這個檔。
//
// 模擬銀行直接在後端程式裡呼叫，不另外開 /api/mock-bank 網址（11/16 決定，04 原本寫成網址）。
// 為什麼：正式站上開一個不用登入就能「轉帳」的網址不安全；Vercel 的函式自己呼叫自己的網址還要多等一次。
// 呼叫的方式還是照外部銀行設計：轉帳帶序號（退款編號）、可能逾時、逾時後用同一個序號查詢結果。
//
// 用帳號末 3 碼決定結果（C4-Q1，11/07 決定），每種結果都能穩定重現：
//   000  帳號有誤
//   997  逾時，查詢結果是沒轉出去；每次重轉都一樣（用來看「重轉 3 次都沒成功」）
//   998  逾時，查詢結果是沒轉出去；同一個帳戶再轉一次就成功（C4 R3 的例子）
//   999  逾時，查詢結果是已轉出
//   其他 成功
// 997 是 11/16 實作時加的：照 11/07 的規則，998 每次都逾時，就看不到「重轉一次就成功」；
// 改成 998 再轉一次成功，「重轉 3 次都沒成功」改用 997 重現。
import { accountHash } from './accountCrypto'

export type TransferResult =
  | { kind: 'success', transferRef: string }
  | { kind: 'invalid_account' }
  | { kind: 'timeout' } // 沒收到回應：不知道錢有沒有轉出去，要用 queryTransfer 確認

export type QueryResult =
  | { kind: 'transferred', transferRef: string }
  | { kind: 'not_transferred' }

const transferRef = (ref: string) => `MB${ref.padStart(10, '0')}`

/** 轉帳。ref 是我們的序號（退款編號）：同一個序號只會轉一次，重送拿到的是第一次的結果 */
export async function transfer(input: { ref: string, account: string, amount: number }): Promise<TransferResult> {
  const db = useDb()
  const { data: existing, error: readError } = await db.from('mock_bank_transfers').select('transferred').eq('ref', input.ref).maybeSingle()
  if (readError) dbError('bank.transfer.read', readError)
  if (existing) return existing.transferred ? { kind: 'success', transferRef: transferRef(input.ref) } : { kind: 'timeout' }

  const tail = input.account.slice(-3)
  if (tail === '000') return { kind: 'invalid_account' }

  const hash = accountHash(input.account)
  let transferred = true
  let timeout = false
  if (tail === '997') {
    transferred = false
    timeout = true
  }
  else if (tail === '998') {
    // 這個帳戶以前轉過（第一次沒轉出去）→ 這次成功
    const { count, error } = await db.from('mock_bank_transfers').select('ref', { count: 'exact', head: true }).eq('account_hash', hash)
    if (error) dbError('bank.transfer.seen', error)
    transferred = (count ?? 0) > 0
    timeout = !transferred
  }
  else if (tail === '999') {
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
  const { data, error } = await useDb().from('mock_bank_transfers').select('transferred').eq('ref', ref).maybeSingle()
  if (error) dbError('bank.query', error)
  // 銀行沒有這個序號＝沒收到這筆轉帳
  return data?.transferred ? { kind: 'transferred', transferRef: transferRef(ref) } : { kind: 'not_transferred' }
}
