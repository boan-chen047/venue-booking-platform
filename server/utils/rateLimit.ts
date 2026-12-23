// 請求次數上限（02「防止濫用」）：避免有人用程式一直打，拖慢其他人的使用。
//
// 次數記在這台伺服器程式的記憶體裡，1 分鐘就清掉，不寫進資料庫（規格：網路位址只暫存 1 分鐘）。
// Vercel 平常只開一份程式同時服務很多人，流量突然很大時會多開幾份，每一份各算各的，
// 所以那時候實際的上限會比設定的寬；要跨份精準計算得另外接共用快取（例如 Redis）。
import { isIPv6 } from 'node:net'
import type { H3Event } from 'h3'
import type { AuthUser } from './currentUser'

/** 一般操作，有登入：每個帳號每分鐘幾次 */
export const GENERAL_LIMIT = 60
/**
 * 一般操作，沒登入：每個網路位址每分鐘幾次（12/23 需求方決定，原本也是 60）。
 * 同一個 Wi-Fi 的人共用一個位址，首頁光開著一分鐘就約 22 次，60 次只夠 2 個人同時看。
 */
export const GUEST_LIMIT = 300
/** 送出預約：每分鐘幾次 */
export const BOOKING_LIMIT = 6
const WINDOW_MS = 60_000

/**
 * 做一個計次器。呼叫一次算一次，回傳要等幾秒（0 表示放行）。
 * 從第 1 次算起 1 分鐘內超過 limit 次就擋 1 分鐘；被擋的時候繼續打不會延長，時間到重新計算。
 */
export function createLimiter(limit: number, maxKeys = 20_000) {
  const seen = new Map<string, { count: number, until: number }>()
  let sweepAt = 0

  function hit(key: string, now = Date.now()): number {
    // 每分鐘把過期的清掉一次
    if (now >= sweepAt) {
      for (const [k, v] of seen) if (v.until <= now) seen.delete(k)
      sweepAt = now + WINDOW_MS
    }
    let r = seen.get(key)
    if (!r || r.until <= now) {
      // 同時太多人（例如大量不同位址的攻擊）：丟掉最早的，記憶體才不會一直變大
      if (!r && seen.size >= maxKeys) seen.delete(seen.keys().next().value!)
      r = { count: 0, until: now + WINDOW_MS }
      seen.set(key, r)
    }
    r.count++
    if (r.count <= limit) return 0
    if (r.count === limit + 1) r.until = now + WINDOW_MS // 剛超過：從現在起擋 1 分鐘
    return Math.ceil((r.until - now) / 1000)
  }
  hit.size = () => seen.size
  return hit
}

/** IPv6 只看前 64 位元：一個家用網路就分得到整段，只換後半段不能當成另一個人 */
function network(ip: string): string {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  if (v4) return v4[1]!
  if (!isIPv6(ip)) return ip
  const [head = '', tail] = ip.toLowerCase().split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const all = tail === undefined ? left : [...left, ...Array.from({ length: Math.max(0, 8 - left.length - right.length) }, () => '0'), ...right]
  return `${all.slice(0, 4).map(h => Number.parseInt(h, 16).toString(16)).join(':')}::/64`
}

/**
 * 訪客的網路位址。在 Vercel 上要看 x-forwarded-for：由平台寫入，外面的人改不了，連線本身的位址拿不到。
 * 在別的地方那個標頭誰都能自己填，只能用連線的位址。
 * 平台用建置時決定的 import.meta.preset 判斷：環境變數 VERCEL 要在 Vercel 後台另外打開才有，
 * 12/23 上線時就是靠它判斷，讀不到位址、訪客完全沒有限制。
 */
export function clientIp(forwardedFor: string | undefined, socketAddress: string | undefined, platform: string | undefined): string | undefined {
  return platform?.startsWith('vercel') ? forwardedFor?.split(',')[0]?.trim() || undefined : socketAddress
}

/** 用誰來計算次數：有登入用帳號，沒登入用網路位址；都沒有（伺服器自己呼叫自己）回 null，不計算 */
export function clientKey(userId: number | null, ip: string | undefined): string | null {
  if (userId !== null) return `user:${userId}`
  return ip ? `ip:${network(ip)}` : null
}

/** 本機開發、BDD 不限制（測試會在 1 分鐘內打很多次）；RATE_LIMIT=off 給壓力測試用，正式環境不要設 */
export function rateLimitOn(): boolean {
  return !import.meta.dev && process.env.RATE_LIMIT !== 'off'
}

/** 擋下來：429，Retry-After 標頭和 retry_after 都是還要等幾秒 */
export function tooManyRequests(event: H3Event, scope: 'general' | 'booking', seconds: number): never {
  setResponseHeader(event, 'Retry-After', seconds)
  throw createError({
    statusCode: 429, statusMessage: 'RATE_LIMITED', message: `操作太頻繁，請等 ${seconds} 秒後再試`,
    data: { code: 'RATE_LIMITED', scope, retry_after: seconds },
  })
}

const bookingHit = createLimiter(BOOKING_LIMIT)

/** 送出預約用：每個帳號每分鐘 6 次，管理者不限制。沒成功的（時段被訂走等）也算 */
export function limitBooking(event: H3Event, member: AuthUser): void {
  if (!rateLimitOn() || member.role === 'admin') return
  const wait = bookingHit(`user:${member.id}`)
  if (wait) tooManyRequests(event, 'booking', wait)
}
