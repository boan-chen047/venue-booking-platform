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
 * 長度要跟 shared/utils/latePayment.ts 的 CONFIRMING_QUERY_LIMIT 一樣（後台用它判斷「付款確認逾時」）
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
  /** confirming：付款確認中；expired：預約已失效、付款還沒結果（有沒有被導回都是這種，從付款建立時間起算） */
  kind: 'confirming' | 'expired'
}

/** 這筆付款現在該不該查：已查的次數還沒到最後一次，而且到了下一次的查詢時間 */
export function isQueryDue(p: PaymentToQuery, now: number = Date.now()): boolean {
  const minutes = p.kind === 'confirming' ? CONFIRMING_QUERY_MINUTES : EXPIRED_QUERY_MINUTES
  const from = Date.parse(p.kind === 'confirming' ? p.returned_at! : p.created_at)
  const next = minutes[p.query_count]
  return next !== undefined && now - from >= next * 60e3
}

/** 是不是最後一次查詢 */
export function isLastQuery(p: PaymentToQuery): boolean {
  const minutes = p.kind === 'confirming' ? CONFIRMING_QUERY_MINUTES : EXPIRED_QUERY_MINUTES
  return p.query_count + 1 >= minutes.length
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
        ecpayTradeNo: `TEST${p.id}`, paymentType: 'Credit_CreditCard', simulated: false,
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
  const COLS = 'id, merchant_trade_no, booking_id, amount, created_at, returned_at, query_count, booking:bookings!inner(status, user_id)'
  // 付款確認中：被導回過、還沒查滿 3 次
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
  const due = [
    ...a.data.filter(keep).map(p => ({ ...strip(p), kind: 'confirming' as const })),
    ...b.data.filter(keep).map(p => ({ ...strip(p), kind: 'expired' as const })),
  ].filter(p => isQueryDue(p))

  const result: PaymentJobResult = { checked: 0, paid: 0, unpaid: 0, noResponse: 0, expired: 0, errors: 0 }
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
      const { data: updated, error } = await db.from('payments').update({ query_count: p.query_count + 1 })
        .eq('id', p.id).eq('query_count', p.query_count).eq('status', 'pending').select('id')
      if (error) dbError('cron.payments.count', error)
      // 付款確認中、最後一次也沒付：預約失效、不算未付款次數，後台付款記錄標紅（migration 010）。
      // 預約已失效的查完就不用再動：本來就失效了、次數也記過了
      if (updated.length && p.kind === 'confirming' && isLastQuery(p)) {
        const { data: done, error: expireError } = await db.rpc('expire_confirming_booking', { p_booking_id: p.booking_id })
        if (expireError) dbError('expire_confirming_booking', expireError)
        if (done) result.expired++
      }
    }
    catch (e) {
      result.errors++
      console.error('[cron] payment', p.id, e)
    }
  }
  return result
}
