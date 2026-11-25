// 退款銀行帳號的加密與解密（04 第一章 refunds：在後端加密，不在資料庫加密，11/12 決定）。
// AES-256-GCM；存進資料庫的是「隨機數 12 位元組＋驗證碼 16 位元組＋密文」。
// 金鑰是環境變數 BANK_ACCOUNT_KEY（32 位元組、base64 編碼），從頭到尾不進資料庫，資料庫或備份外洩也解不開。
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

const IV_BYTES = 12 // GCM 建議的隨機數長度
const TAG_BYTES = 16

function key(): Buffer {
  const raw = process.env.BANK_ACCOUNT_KEY
  const buf = raw ? Buffer.from(raw, 'base64') : Buffer.alloc(0)
  if (buf.length !== 32) {
    // 訊息只說缺什麼，不印出值。用一般的 Error：前端只會收到 500，訊息留在伺服器紀錄；
    // 也不用 Nuxt 自動匯入的 createError，單元測試才能直接載入這個檔
    throw new Error('環境變數 BANK_ACCOUNT_KEY 要是 32 位元組的 base64 字串，請照 .env.example 設定')
  }
  return buf
}

/** 加密，回傳 PostgREST 收 bytea 的格式（\x 開頭的十六進位） */
export function encryptAccount(account: string): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  const body = Buffer.concat([cipher.update(account, 'utf8'), cipher.final()])
  return `\\x${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('hex')}`
}

/** 解密資料庫讀回來的 bytea（\x 開頭的十六進位）。被改過的密文會丟錯誤（GCM 的驗證碼對不上） */
export function decryptAccount(stored: string): string {
  const buf = Buffer.from(stored.replace(/^\\x/, ''), 'hex')
  const decipher = createDecipheriv('aes-256-gcm', key(), buf.subarray(0, IV_BYTES))
  decipher.setAuthTag(buf.subarray(IV_BYTES, IV_BYTES + TAG_BYTES))
  return Buffer.concat([decipher.update(buf.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8')
}

/** 帳號的雜湊值：模擬銀行用來判斷「這個帳號以前轉過沒有」，不用存完整帳號 */
export function accountHash(account: string): string {
  return createHash('sha256').update(account).digest('hex')
}
