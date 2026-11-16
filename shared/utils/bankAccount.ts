// 退款帳戶的整理、位數檢查與遮罩（02 規格書「退款帳戶」、功能清單 C3）。
// 前端（填寫時馬上提示）和之後的後端（送出時再檢查一次）共用，兩邊的規則才不會不一樣。

/** 位數表裡沒有的銀行，用 10～14 碼檢查 */
export const DEFAULT_ACCOUNT_LENGTHS = [10, 11, 12, 13, 14]

/**
 * 整理帳號：全形數字轉半形，去掉空白和「-」（照存摺抄的不該被擋下）。
 * @returns 只有數字的帳號；有其他字元就回傳 null
 */
export function normalizeAccount(input: string): string | null {
  const cleaned = input
    .replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xfee0))
    .replace(/[\s\-－]/g, '')
  return /^\d+$/.test(cleaned) ? cleaned : null
}

/** 這家銀行的帳號可以是幾碼 */
export function accountLengths(bank: { account_lengths: number[] }): number[] {
  return bank.account_lengths.length ? bank.account_lengths : DEFAULT_ACCOUNT_LENGTHS
}

/** 「14 碼」「10～14 碼」「12 或 14 碼」 */
export function lengthsText(lengths: number[]): string {
  const sorted = [...lengths].sort((a, b) => a - b)
  const first = sorted[0]!
  const last = sorted.at(-1)!
  if (sorted.length === 1) return `${first} 碼`
  // 連續的數字寫成範圍
  if (last - first === sorted.length - 1) return `${first}～${last} 碼`
  return `${sorted.join(' 或 ')} 碼`
}

/**
 * 遮罩帳號，中間至少遮 4 碼：12 碼以上留前 3 末 5、11 碼留前 3 末 4、10 碼以下留前 3 末 3。
 * 例：12345678901234 → 123＊＊＊＊＊＊45678
 */
export function maskAccount(account: string): string {
  const tail = account.length >= 12 ? 5 : account.length === 11 ? 4 : 3
  if (account.length <= 3 + tail) return account
  return `${account.slice(0, 3)}${'＊'.repeat(account.length - 3 - tail)}${account.slice(-tail)}`
}
