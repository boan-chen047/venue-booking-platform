// 排程要做、而且要問外面的工作（11/28 拆成兩支排程 API，可以分批打開、分批驗證）：
//   confirmOpenRefunds  退款：處理中卡超過 2 分鐘的先改成確認中，確認中的向銀行查（02 圖 9B）→ /api/cron/confirm-refunds 每分鐘
//   queryDuePayments    付款：到了查詢時間的訂單向綠界查（02 圖 13）→ /api/cron/query-payments 每 5 分鐘
// 只動資料庫的工作（逾時釋放、每月 1 日次數歸零）不在這裡，直接由資料庫的排程執行，Vercel 當掉也照常跑。
//
// 一筆出錯只記下來、繼續處理下一筆，不讓一筆卡住後面的人。
// 兩次排程剛好重疊時也不會重複處理：退款由資料庫函式擋（已經有結果就 INVALID_STATE），
// 付款的查詢次數只在「還是原本的次數」時才加 1，入帳的 mark_paid 本身就能重複呼叫。
import type { EcpayConfig, EcpayResult } from './ecpay'
import { EXPIRED_QUERY_MINUTES } from '#shared/utils/latePayment'

// 預約已失效、付款還沒結果（有沒有被導回都一樣）：從付款建立的時間起第 20、40 分鐘查詢（功能清單第 19 題；
// 11/29 擴大到有被導回的）。EXPIRED_QUERY_MINUTES 放在 shared/utils/latePayment.ts，預約明細和後台判斷「還在確認」也用同一份

/**
 * 付款確認中：從被導回的時間起，第幾分鐘向綠界查詢（綠界官方建議信用卡付款 10 分鐘後才查，查太頻繁會被擋 30 分鐘）。
 * 長度要跟 shared/utils/latePayment.ts 的 CONFIRMING_QUERY_LIMIT 一樣（後台用它判斷「付款確認逾時」）。
 * 資料庫的 finish_confirming_query、mark_payment_failed（migration 015）也寫死 3，改這裡要一起改
 */
export const CONFIRMING_QUERY_MINUTES = [10, 20, 40]

export interface CronScope {
  /** 只處理這幾筆預約。只有開發模式的 BDD 會用：測試自己決定什麼時候跑排程 */
  bookingIds?: number[]
  /**
   * 跳過測試帳號（line_user_id 是 test- 開頭）的資料。正式環境一律開著（11/28 決定）：
   * BDD 直接在正式資料庫跑，要控制時間點、要假裝綠界的回答，正式排程搶先處理就會打亂測試。
   * 真的顧客的 LINE 編號是 U 開頭，不會被跳過
   */
  skipTestAccounts?: boolean
}

export interface PaymentToQuery {
  id: number
  merchant_trade_no: string
  booking_id: number
  amount: number
  created_at: string
  returned_at: string | null
  query_count: number
  /**
   * confirming：付款確認中、這筆是期限內導回的（從導回時間起算）；
   * expired：預約已失效、付款還沒結果（有沒有被導回都是這種），或預約因別筆付款在確認中、這筆期限過了才導回（從付款建立時間起算）
   */
  kind: 'confirming' | 'expired'
}

/**
 * 這筆付款是不是在付款期限內被導回：returned_at < expires_at。
 * 剛好在期限那一刻導回的算逾期，跟資料庫 mark_payment_returned 的「expires_at <= now() 就先逾時」同一條線
 */
export function isInTimeReturn(returnedAt: string, expiresAt: string): boolean {
  return toMicros(returnedAt) < toMicros(expiresAt)
}

/**
 * 時間字串換成微秒（資料庫的 timestamptz 精確到微秒，Date.parse 只到毫秒）。
 * 只差不到 1 毫秒時 Date.parse 會當成一樣，跟資料庫判斷不一致：期限內導回的被當成逾期、
 * 不進付款確認中的查詢，預約就會一直停在付款確認中
 */
function toMicros(s: string): bigint {
  const frac = /\.(\d+)/.exec(s)?.[1] ?? ''
  const seconds = Date.parse(s.replace(/\.\d+/, ''))
  if (Number.isNaN(seconds)) throw new Error(`時間格式不對：${s}`)
  return BigInt(seconds) * 1000n + BigInt((frac + '000000').slice(0, 6))
}

/** 這筆付款現在該不該查：已查的次數還沒到最後一次，而且到了下一次的查詢時間 */
export function isQueryDue(p: PaymentToQuery, now: number = Date.now()): boolean {
  const minutes = p.kind === 'confirming' ? CONFIRMING_QUERY_MINUTES : EXPIRED_QUERY_MINUTES
  const from = Date.parse(p.kind === 'confirming' ? p.returned_at! : p.created_at)
  const next = minutes[p.query_count]
  return next !== undefined && now - from >= next * 60e3
}

/** 要跳過的帳號：skipTestAccounts 時是所有測試帳號，不然是空的 */
async function skippedUsers(scope: CronScope): Promise<Set<number>> {
  if (!scope.skipTestAccounts) return new Set()
  const { data, error } = await useDb().from('users').select('id').like('line_user_id', 'test-%')
  if (error) dbError('cron.test-users', error)
  return new Set(data.map(u => u.id))
}

/** 向綠界查詢。開發模式下 BDD 指定了結果就用指定的（server/utils/testDoubles.ts），不然照常問綠界 */
async function queryEcpay(config: EcpayConfig, p: PaymentToQuery): Promise<{ status: 'paid' | 'unpaid' | 'failed', result: EcpayResult } | null> {
  const fake = testDoubles()?.ecpayQuery.get(p.merchant_trade_no)
  if (fake === 'no_response') return null
  if (fake) {
    return {
      status: fake,
      result: {
        tradeNo: p.merchant_trade_no, paid: fake === 'paid', amount: p.amount,
        ecpayTradeNo: `TEST${p.id}`, paymentType: 'Credit_CreditCard', simulated: false, paidAt: null,
      },
    }
  }
  return queryTrade(config, p.merchant_trade_no)
}

export interface RefundJobResult { checked: number, errors: number }

/** 查所有還沒有結果、該查了的退款 */
export async function confirmOpenRefunds(scope: CronScope = {}): Promise<RefundJobResult> {
  let q = useDb().from('refunds').select('id, status, amount, created_at, confirming_since, booking_id, booking:bookings!inner(user_id)')
    .in('status', ['processing', 'confirming'])
  if (scope.bookingIds) q = q.in('booking_id', scope.bookingIds)
  const [{ data, error }, skip] = await Promise.all([q, skippedUsers(scope)])
  if (error) dbError('cron.refunds', error)

  const result: RefundJobResult = { checked: 0, errors: 0 }
  for (const { booking, ...f } of data) {
    if (skip.has(booking.user_id) || !shouldConfirm(f)) continue
    try {
      await confirmRefund(f)
      result.checked++
    }
    catch (e) {
      result.errors++
      console.error('[cron] refund', f.id, e)
    }
  }
  return result
}

export interface PaymentJobResult { checked: number, paid: number, unpaid: number, noResponse: number, expired: number, errors: number }

/** 查所有到了查詢時間的付款 */
export async function queryDuePayments(scope: CronScope = {}): Promise<PaymentJobResult> {
  const db = useDb()
  const COLS = 'id, merchant_trade_no, booking_id, amount, created_at, returned_at, query_count, booking:bookings!inner(status, user_id, expires_at)'
  // 付款確認中：被導回過、還沒查滿 3 次。期限內導回的才照付款確認中查（下面 isInTimeReturn 分流）
  let confirming = db.from('payments').select(COLS).eq('status', 'pending').not('returned_at', 'is', null)
    .lt('query_count', CONFIRMING_QUERY_MINUTES.length).eq('booking.status', 'payment_confirming')
  // 預約已失效、付款還沒結果、還沒查滿 2 次。有沒有被導回都查（11/29）：預約先失效、顧客才付完被導回、
  // 通知又沒到的，以前兩條都撈不到，錢扣了沒人處理。付款確認中查滿 3 次才失效的，次數已經是 3，這裡撈不到
  let expired = db.from('payments').select(COLS).eq('status', 'pending')
    .lt('query_count', EXPIRED_QUERY_MINUTES.length).eq('booking.status', 'expired')
  if (scope.bookingIds) {
    confirming = confirming.in('booking_id', scope.bookingIds)
    expired = expired.in('booking_id', scope.bookingIds)
  }
  const [a, b, skip] = await Promise.all([confirming, expired, skippedUsers(scope)])
  if (a.error) dbError('cron.payments.confirming', a.error)
  if (b.error) dbError('cron.payments.expired', b.error)

  const keep = (p: (typeof a.data)[number]) => !skip.has(p.booking.user_id)
  const strip = ({ booking: _, ...p }: (typeof a.data)[number]) => p
  // 預約在付款確認中，但這筆是另開分頁、期限過了才導回的：不能延長保留，照「預約已失效」的時程查
  // （付款建立後第 20、40 分鐘、最多 2 次），不用掉付款確認中的 3 次；不然等預約失效時次數已經用完，
  // 錢扣了、通知又沒到就沒人再查（migration 015 的 finish_confirming_query 也只收期限內導回的）
  const result: PaymentJobResult = { checked: 0, paid: 0, unpaid: 0, noResponse: 0, expired: 0, errors: 0 }
  const inTime: typeof a.data = []
  const lateOnConfirming: typeof a.data = []
  for (const p of a.data.filter(keep)) {
    try {
      if (isInTimeReturn(p.returned_at!, p.booking.expires_at)) inTime.push(p)
      else if (p.query_count < EXPIRED_QUERY_MINUTES.length) lateOnConfirming.push(p)
    }
    catch (e) {
      // 時間格式異常只跳過這一筆，不中斷整輪
      result.errors++
      console.error('[cron] payment', p.id, e)
    }
  }
  // 兩個查詢同時送出，中間預約剛好從付款確認中變成已失效時，同一筆會兩邊都撈到：只留一次，同一輪不重複問綠界。
  // 已失效的放前面：預約已經失效，照已失效的查，不用再呼叫一次沒作用的 finish_confirming_query
  const seen = new Set<number>()
  const due = [
    ...b.data.filter(keep).map(p => ({ ...strip(p), kind: 'expired' as const })),
    ...inTime.map(p => ({ ...strip(p), kind: 'confirming' as const })),
    ...lateOnConfirming.map(p => ({ ...strip(p), kind: 'expired' as const })),
  ].filter(p => !seen.has(p.id) && (seen.add(p.id), true)).filter(p => isQueryDue(p))

  if (!due.length) return result
  const config = ecpayConfig()

  for (const p of due) {
    try {
      const q = await queryEcpay(config, p)
      result.checked++
      // 綠界沒回應（或回應的檢查碼不對）：這次不算查過，下一輪再查（02 圖 13）
      if (!q) {
        result.noResponse++
        continue
      }
      // 已付款：照付款成功處理。預約已失效的，mark_paid 會照「期限過了才付款」的規則判斷（02 圖 7）
      if (q.status === 'paid') {
        await settlePayment(q.result)
        result.paid++
        continue
      }
      // 還沒付款（綠界說付款失敗也一樣當成沒付）：記下查過幾次。只在次數還是原本的時候才加，兩次排程重疊也只加一次
      result.unpaid++
      if (p.kind === 'confirming') {
        // 付款確認中：加次數和「最後一次也沒付就改成已失效」在同一個資料庫交易（migration 015，11/30）。
        // 以前分兩次寫，中間出錯時次數已經是 3、排程再也挑不到，預約一直卡在付款確認中。
        // 失效時不算未付款次數，後台付款記錄標紅（migration 010）；同一筆預約還有別筆付款在等確認就先不失效
        const { data, error } = await db.rpc('finish_confirming_query', { p_payment_id: p.id, p_query_count: p.query_count })
        if (error) dbError('finish_confirming_query', error)
        if ((data as { expired?: boolean } | null)?.expired) result.expired++
      }
      else {
        // 預約已失效（或期限過了才導回）的查完就不用再動：預約的狀態交給別筆付款或逾時處理
        const { error } = await db.from('payments').update({ query_count: p.query_count + 1 })
          .eq('id', p.id).eq('query_count', p.query_count).eq('status', 'pending')
        if (error) dbError('cron.payments.count', error)
      }
    }
    catch (e) {
      result.errors++
      console.error('[cron] payment', p.id, e)
    }
  }
  return result
}
