// LINE 使用者編號的雜湊值（04 第一章 users.line_id_hash、A2 規則 5）。
// 停權或禁約中刪除帳號時留著它；同一個 LINE 回來建新帳號時，用它找到舊帳號、套上一樣的限制。
// 用 HMAC-SHA256：雜湊值反推不回 LINE 編號，加了伺服器端的密鑰，資料外洩也不能拿 LINE 編號去比對。
// 密鑰用 SESSION_SECRET 加上用途標籤，不另外設環境變數（12/21，決策紀錄）。
// 注意：換掉 SESSION_SECRET 之後，之前留的雜湊值就對不上，停權、禁約中刪除帳號的人回來不會再套上限制。
import { createHmac } from 'node:crypto'

const PURPOSE = 'line-id-hash:v1:'

export function lineIdHash(lineUserId: string, secret: string = sessionSecret()): string {
  return createHmac('sha256', secret).update(PURPOSE + lineUserId).digest('hex')
}
