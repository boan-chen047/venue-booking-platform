// 每一個從外面進來的請求（頁面、API）都先經過這裡計次，超過上限就擋 1 分鐘（02「防止濫用」）。
// 圖片、程式檔由 Vercel 的 CDN 直接送出，不會到這裡。送出預約另外有自己的上限（limitBooking）。
import { randomUUID } from 'node:crypto'

/**
 * 不限制的網址：綠界、LINE 送來的通知和導回（擋了付款狀態會慢，或顧客付完款看到錯誤）、
 * 排程（有密鑰）、登入流程（擋在一半會登不進來）。
 * 一個一個列，不用開頭比對：不然隨便編一個 /api/auth/xxx 就能繞過。
 */
const FREE = new Set([
  '/api/webhooks/ecpay', '/api/webhooks/ecpay/return', '/api/webhooks/line',
  '/api/cron/backup', '/api/cron/confirm-refunds', '/api/cron/query-payments', '/api/cron/retry-reminders', '/api/cron/send-reminders',
  '/api/auth/line', '/api/auth/line/callback', '/api/auth/logout',
])

// 產生頁面時，伺服器會在內部再呼叫自己的 API，框架把外面那個請求的標頭原樣帶過去。
// 第一次計次後在標頭放一個只有這份程式知道的隨機值，內部的呼叫帶著它就不再算一次：開一頁只算 1 次。
const COUNTED = 'x-rate-counted'
const TOKEN = randomUUID()

const memberHit = createLimiter(GENERAL_LIMIT)
const guestHit = createLimiter(GUEST_LIMIT)
/** 被擋的帳號是不是管理者：1 分鐘內只查一次資料庫 */
const admins = new Map<string, { admin: boolean, until: number }>()

async function isAdmin(event: Parameters<typeof getAuth>[0], key: string): Promise<boolean> {
  const now = Date.now()
  const known = admins.get(key)
  if (known && known.until > now) return known.admin
  const auth = await getAuth(event)
  const admin = auth.state === 'member' && auth.user.role === 'admin'
  if (admins.size > 1000) admins.clear()
  admins.set(key, { admin, until: now + 60_000 })
  return admin
}

export default defineEventHandler(async (event) => {
  if (!rateLimitOn() || getRequestHeader(event, COUNTED) === TOKEN) return
  if (FREE.has(event.path.split('?')[0]!)) return

  // 登入憑證有簽章，不用查資料庫就知道是哪個帳號
  const session = await readSession(event)
  // x-forwarded-for 在 Vercel 上由平台寫入，外面的人改不了；在別的地方誰都能自己填，不能用
  const ip = process.env.VERCEL ? getRequestHeader(event, 'x-forwarded-for')?.split(',')[0]?.trim() : event.node.req.socket?.remoteAddress
  const key = clientKey(session?.userId ?? null, ip)
  event.node.req.headers[COUNTED] = TOKEN
  if (!key) return

  const wait = session ? memberHit(key) : guestHit(key)
  if (!wait) return
  // 管理者不限制。超過了才查身分，平常不多花一次查詢
  if (session && await isAdmin(event, key)) return
  tooManyRequests(event, 'general', wait)
})
