// 排程要做、而且要問外面的工作（11/28 拆成兩支排程 API，可以分批打開、分批驗證）：
//   confirmOpenRefunds  退款：處理中卡超過 2 分鐘的先改成確認中，確認中的向銀行查（02 圖 9B）→ /api/cron/confirm-refunds 每分鐘
//   queryDuePayments    付款：重播沒處理完的綠界通知、到了查詢時間的訂單向綠界查、對帳（02 圖 13）→ /api/cron/query-payments 每 5 分鐘
// 只動資料庫的工作（逾時釋放、每月 1 日次數歸零）不在這裡，直接由資料庫的排程執行，Vercel 當掉也照常跑。
//
// 一筆出錯只記下來、繼續處理下一筆，不讓一筆卡住後面的人。
// 兩次排程剛好重疊時也不會重複處理（12/07 ACID 檢查 F16）：
//   付款：問綠界之前先「領取」這筆（lease_until，2 分鐘），領不到就跳過，同一筆不會被兩輪同時問；
//         寫回結果時資料庫只在「查詢次數還是原本的」時才加 1，晚回來的舊結果不會蓋掉新的；入帳的 mark_paid 本身就能重複呼叫
//   退款：由資料庫函式擋（已經有結果就 INVALID_STATE），模擬銀行的序號「先寫先贏」
// 每輪最多處理 BATCH 筆，先處理沒查過、最久沒查的（F15：以前不排序、在程式裡才篩，資料多了後面的永遠輪不到）。
import { randomUUID } from 'node:crypto'
import type { EcpayConfig, EcpayParams, EcpayResult, TradeQueryStatus } from './ecpay'
import { CONFIRM_AFTER_MS, CONFIRM_GIVE_UP_MS, PROCESSING_STALE_MS } from './refunds'
import { EXPIRED_QUERY_MINUTES } from '#shared/utils/latePayment'

// 預約已失效、付款還沒結果（有沒有被導回都一樣）：從付款建立的時間起第 20、40 分鐘查詢（功能清單第 19 題；
// 11/29 擴大到有被導回的）。EXPIRED_QUERY_MINUTES 放在 shared/utils/latePayment.ts，預約明細和後台判斷「還在確認」也用同一份

/**
 * 付款確認中：從被導回的時間起，第幾分鐘向綠界查詢（綠界官方建議信用卡付款 10 分鐘後才查，查太頻繁會被擋 30 分鐘）。
 * 長度要跟 shared/utils/latePayment.ts 的 CONFIRMING_QUERY_LIMIT 一樣（後台用它判斷「付款確認逾時」）。
 * 資料庫的 has_waiting_payment、settle_confirming_booking、finish_confirming_query（migration 021）也寫死 3，改這裡要一起改
 */
export const CONFIRMING_QUERY_MINUTES = [10, 20, 40]

/**
 * 一般查詢結束後的對帳：從付款建立的時間起，第幾分鐘再向綠界查一次（2 小時、24 小時，12/07 ACID 檢查 F9）。
 * 一般查詢最晚在導回後 40 分鐘結束；之後綠界才確認成功、通知又全部沒到的，靠這兩次找回來。
 * 長度要跟資料庫 finish_reconcile 的 2 一樣（最後一次還不知道結果才標「需人工對帳」）
 */
export const RECONCILE_MINUTES = [120, 1440] // 長度要等於 shared/utils/latePayment.ts 的 RECONCILE_LIMIT（後台「放棄付款」用）

/** 每輪最多處理幾筆（F15） */
const BATCH = 200
/** 付款查詢的領取時間（F16）：比綠界查詢的逾時 15 秒長很多，比排程間隔 5 分鐘短 */
const LEASE_MS = 2 * 60e3
/** 綠界通知收到多久還沒標已處理，就當成中途失敗、要重播（F9）。太短會跟正在處理的 webhook 撞在一起 */
const REPLAY_AFTER_MS = 2 * 60e3
/** 重播只看最近多久的通知：太舊的（例如找不到訂單的假通知）不要一直重播 */
const REPLAY_WITHIN_MS = 24 * 3600e3
/** 重播一輪最多往後讀幾頁（每頁 BATCH 則） */
const REPLAY_PAGES = 10
/** 一般查詢（付款確認中、預約已失效等）只查建立 24 小時內的；之後只剩對帳，綠界一直沒回應的才會轉人工（Codex 第 4 輪） */
const GENERAL_QUERY_WITHIN_MS = 24 * 3600e3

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
  reconcile_count?: number
  /** pending 或 failed（對帳才會查到失敗的） */
  status?: string
  /**
   * confirming：付款確認中、這筆是期限內導回的（從導回時間起算）；
   * expired：預約已失效、已取消、或已由別筆付款成立，這筆付款還沒結果（從付款建立時間起算，查 2 次）；
   * reconcile：一般查詢結束、還是待付款或付款失敗的，建立後 2 小時、24 小時各對帳一次
   */
  kind: 'confirming' | 'expired' | 'reconcile'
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
  if (p.kind === 'reconcile') {
    const next = RECONCILE_MINUTES[p.reconcile_count ?? 0]
    return next !== undefined && now - Date.parse(p.created_at) >= next * 60e3
  }
  const minutes = p.kind === 'confirming' ? CONFIRMING_QUERY_MINUTES : EXPIRED_QUERY_MINUTES
  const from = Date.parse(p.kind === 'confirming' ? p.returned_at! : p.created_at)
  const next = minutes[p.query_count]
  return next !== undefined && now - from >= next * 60e3
}

/** skipTestAccounts 時，在資料庫就排除測試帳號（關聯到 users 看 is_test，migration 021）。
 * 以前先讀出所有測試帳號的編號、串進網址，帳號一多網址會太長（agy 第 3 輪）；
 * 不直接寫 line_user_id not like：已刪除帳號的 line_user_id 是空的，會被一起排掉（agy 第 4 輪） */

/** 向綠界查詢。開發模式下 BDD 指定了結果就用指定的（server/utils/testDoubles.ts），不然照常問綠界。後台「重新查詢付款」也用 */
export async function queryEcpay(config: EcpayConfig, p: Pick<PaymentToQuery, 'id' | 'merchant_trade_no' | 'amount'>): Promise<{ status: TradeQueryStatus, result: EcpayResult } | null> {
  const fake = testDoubles()?.ecpayQuery.get(p.merchant_trade_no)
  if (fake === 'no_response') return null
  if (fake) {
    return {
      status: fake,
      result: {
        tradeNo: p.merchant_trade_no, paid: fake === 'paid', awaiting: false, amount: p.amount,
        ecpayTradeNo: `TEST${p.id}`, paymentType: 'Credit_CreditCard', simulated: false, paidAt: null,
      },
    }
  }
  return queryTrade(config, p.merchant_trade_no)
}

export interface RefundJobResult { checked: number, errors: number }

/**
 * 查所有還沒有結果、該查了的退款。在資料庫就篩好（F15，兩人第 1、2 輪）：
 *   處理中、建立滿 2 分鐘（轉帳途中後端中斷了）；確認中、改成確認中滿 5 秒、未滿 30 分鐘
 * 測試帳號也在資料庫就排除，先查沒查過、最久沒查的，一次最多 BATCH 筆。
 * 時間門檻最後再用 shouldConfirm 確認一次（跟顧客的退款結果頁同一份規則）
 */
export async function confirmOpenRefunds(scope: CronScope = {}): Promise<RefundJobResult> {
  const now = Date.now()
  const iso = (ms: number) => new Date(now - ms).toISOString()
  let q = useDb().from('refunds').select('id, status, amount, created_at, confirming_since, booking_id, booking:bookings!inner(user:users!inner(is_test))')
    .or(`and(status.eq.processing,created_at.lte.${iso(PROCESSING_STALE_MS)}),and(status.eq.confirming,confirming_since.lte.${iso(CONFIRM_AFTER_MS)},confirming_since.gt.${iso(CONFIRM_GIVE_UP_MS)})`)
  if (scope.skipTestAccounts) q = q.eq('booking.user.is_test', false)
  if (scope.bookingIds) q = q.in('booking_id', scope.bookingIds)
  const { data, error } = await q.order('last_checked_at', { ascending: true, nullsFirst: true }).order('id').limit(BATCH)
  if (error) dbError('cron.refunds', error)

  const result: RefundJobResult = { checked: 0, errors: 0 }
  for (const { booking: _, ...f } of data) {
    if (!shouldConfirm(f)) continue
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

export interface PaymentJobResult {
  checked: number
  paid: number
  unpaid: number
  noResponse: number
  expired: number
  /** 重播了幾則中途失敗的綠界通知（F9） */
  replayed: number
  errors: number
}

/**
 * 每 5 分鐘的付款排程：
 *   1 重播收到超過 2 分鐘、還沒標已處理的綠界通知（F9）
 *   2 到了查詢時間的付款向綠界查：付款確認中（期限內導回的）、預約已失效／已取消／已由別筆成立的待付款（F4）、
 *     一般查詢結束後的對帳（F9）
 */
export async function queryDuePayments(scope: CronScope = {}): Promise<PaymentJobResult> {
  const result: PaymentJobResult = { checked: 0, paid: 0, unpaid: 0, noResponse: 0, expired: 0, replayed: 0, errors: 0 }
  await replayNotifications(scope, result)

  const due = await duePayments(scope)
  if (!due.length) return result
  const config = ecpayConfig()
  const db = useDb()

  for (const p of due) {
    // 這一輪領到的識別值；處理完（不論結果）放掉領取，下一輪不用等 2 分鐘過期
    let held: string | null = null
    try {
      // 先領取（F16）：領不到代表另一輪正在問綠界這筆，跳過。
      // 次數也要跟撈出來時一樣：另一輪剛查完、加了次數的話，這邊手上的是舊資料，不再問一次（Codex 第 3 輪）。
      // 領取時就記查詢時間：綠界沒回應的也會排到後面，不會一直卡在每輪的前 200 筆
      // 領取識別值：之後寫回結果時資料庫比對它，這一輪的領取過期、被下一輪接手的話，舊結果寫不回去（Codex 第 5 輪）
      const nowIso = new Date().toISOString()
      const token = randomUUID()
      const { data: claimed, error: claimError } = await db.from('payments')
        .update({ lease_until: new Date(Date.now() + LEASE_MS).toISOString(), last_queried_at: nowIso, lease_token: token })
        .eq('id', p.id).in('status', ['pending', 'failed']).is('anomaly', null)
        .eq('query_count', p.query_count).eq('reconcile_count', p.reconcile_count ?? 0)
        .or(`lease_until.is.null,lease_until.lt.${nowIso}`)
        .select('id')
      if (claimError) dbError('cron.payments.claim', claimError)
      if (!claimed.length) continue
      held = token

      const q = await queryEcpay(config, p)
      result.checked++
      // 綠界沒回應（或回應不可信）：這次不算查過，領取 2 分鐘後自己過期，下一輪再查（02 圖 13）。
      // 對帳例外：沒回應也算一次對帳、而且是「還不知道結果」，24 小時那次還是沒回應就標需人工對帳；
      // 不然綠界一直沒回應的，滿 48 小時就不再撈，也沒人知道（Codex 第 3 輪）
      if (!q) {
        result.noResponse++
        if (p.kind === 'reconcile') {
          const { error } = await db.rpc('finish_reconcile', { p_payment_id: p.id, p_reconcile_count: p.reconcile_count ?? 0, p_unresolved: true, p_lease_token: token })
          if (error) dbError('finish_reconcile', error)
        }
        continue
      }
      // 已付款：照付款成功處理（預約已失效、已取消的照晚到付款的規則；已由別筆成立的記成重複付款）
      if (q.status === 'paid') {
        const { outcome } = await settlePayment(q.result)
        // 等一下再試、金額不符（交給管理者）都不算入帳成功（agy 第 3 輪）
        if (outcome === 'retry_later' || outcome === 'amount_mismatch') result.errors++
        else result.paid++
        continue
      }
      // 不認得的狀態代碼：連續 3 次才算一次查詢（F2）；對帳時直接算，最後一次還不知道就標需人工對帳
      let unresolved = false
      if (q.status === 'unknown') {
        unresolved = true
        if (p.kind !== 'reconcile') {
          const { data: count, error } = await db.rpc('note_unknown_query', { p_payment_id: p.id, p_lease_token: token })
          if (error) dbError('note_unknown_query', error)
          if (!count) continue
        }
      }
      result.unpaid++
      if (p.kind === 'confirming') {
        // 付款確認中：加次數和「最後一次也沒付就改成已失效」在同一個資料庫交易（migration 015、021）
        const { data, error } = await db.rpc('finish_confirming_query', { p_payment_id: p.id, p_query_count: p.query_count, p_lease_token: token })
        if (error) dbError('finish_confirming_query', error)
        if ((data as { expired?: boolean } | null)?.expired) result.expired++
      }
      else if (p.kind === 'expired') {
        const { error } = await db.rpc('count_payment_query', { p_payment_id: p.id, p_query_count: p.query_count, p_lease_token: token })
        if (error) dbError('count_payment_query', error)
      }
      else {
        // 對帳：被導回過（綠界說付款成功）卻查不到、或一直回不認得的代碼，最後一次標「需人工對帳」；
        // 綠界明確說還沒付、也沒被導回過的（進了綠界就關掉），安靜結束。
        // 綠界已經明確通知失敗的（failed）、已經標「付款確認逾時」（查滿 3 次）的，不再改標（agy 第 3 輪）
        const returnedOpen = p.status === 'pending' && p.returned_at !== null && p.query_count < CONFIRMING_QUERY_MINUTES.length
        const { error } = await db.rpc('finish_reconcile', {
          p_payment_id: p.id, p_reconcile_count: p.reconcile_count ?? 0, p_unresolved: unresolved || returnedOpen, p_lease_token: token,
        })
        if (error) dbError('finish_reconcile', error)
      }
    }
    catch (e) {
      result.errors++
      console.error('[cron] payment', p.id, e)
    }
    finally {
      // 放掉自己的領取：只放識別值還是自己的那筆（被下一輪接手的不會被清掉，Codex 第 5 輪）。
      // 以前綠界沒回應時領取要等 2 分鐘才過期，緊接著的下一輪查不到這筆（BDD C1-1、C1-2 抓到）
      if (held) {
        const { error } = await db.from('payments').update({ lease_until: null }).eq('id', p.id).eq('lease_token', held)
        if (error) console.error('[cron] payment.release', p.id, error)
      }
    }
  }
  return result
}

/** 1 重播中途失敗的綠界通知：跟 webhook 同一套處理（processNotification），入帳本身可以重複呼叫 */
async function replayNotifications(scope: CronScope, result: PaymentJobResult): Promise<void> {
  // BDD 指定預約時只處理那幾筆的通知（用訂單編號對回去）
  let tradeNos: string[] | null = null
  if (scope.bookingIds) {
    const { data, error } = await useDb().from('payments').select('merchant_trade_no').in('booking_id', scope.bookingIds)
    if (error) dbError('cron.replay.scope', error)
    tradeNos = data.map(p => p.merchant_trade_no)
    if (!tradeNos.length) return
  }
  const now = Date.now()
  // 一頁一頁往後讀（照通知編號）：測試帳號的通知要跳過，只讀第一頁的話，前面全是測試通知時後面的正常通知會一直輪不到（Codex 第 4 輪）。
  // 一輪最多處理 BATCH 則、最多讀 REPLAY_PAGES 頁
  let after = 0
  let handled = 0
  for (let page = 0; page < REPLAY_PAGES && handled < BATCH; page++) {
    let q = useDb().from('payment_notifications').select('id, payload, merchant_trade_no')
      .eq('is_valid', true).is('processed_at', null).gt('id', after)
      .lte('received_at', new Date(now - REPLAY_AFTER_MS).toISOString())
      .gt('received_at', new Date(now - REPLAY_WITHIN_MS).toISOString())
    if (tradeNos) q = q.in('merchant_trade_no', tradeNos)
    const { data, error } = await q.order('id').limit(BATCH)
    if (error) dbError('cron.replay', error)
    if (!data.length) return
    after = data[data.length - 1]!.id
    // 正式排程：測試帳號的通知不重播（BDD 自己控制什麼時候處理，agy 第 3 輪）
    let skip = new Set<string>()
    if (scope.skipTestAccounts) {
      const { data: tests, error: testError } = await useDb().from('payments')
        .select('merchant_trade_no, booking:bookings!inner(user:users!inner(is_test))')
        .in('merchant_trade_no', [...new Set(data.map(n => n.merchant_trade_no))])
        .eq('booking.user.is_test', true)
      if (testError) dbError('cron.replay.test-accounts', testError)
      skip = new Set(tests.map(t => t.merchant_trade_no))
    }
    for (const n of data) {
      if (skip.has(n.merchant_trade_no) || handled >= BATCH) continue
      handled++
      try {
        await processNotification(n.id, n.payload as EcpayParams)
        result.replayed++
      }
      catch (e) {
        result.errors++
        console.error('[cron] replay', n.id, e)
      }
    }
    if (data.length < BATCH) return
  }
}

/** 2 該查的付款：三種一起撈、在程式裡分類，最後用 isQueryDue 看到了查詢時間沒有 */
async function duePayments(scope: CronScope): Promise<PaymentToQuery[]> {
  const db = useDb()
  const COLS = 'id, merchant_trade_no, booking_id, amount, status, created_at, returned_at, query_count, reconcile_count, booking:bookings!inner(status, expires_at, user:users!inner(is_test))'
  const now = Date.now()
  // 付款確認中：被導回過、還沒查滿 3 次。期限內導回的才照付款確認中查（下面 isInTimeReturn 分流）
  const base = () => db.from('payments').select(COLS)
  type Query = ReturnType<typeof base>
  // filter('not.is')：跟 .not() 一樣，但不會把型別收窄，三個查詢才能共用下面的 narrow
  // 資料庫先篩掉還沒到第一次查詢時間的、建立超過 24 小時的：每輪的 200 筆才不會被還不用查的佔滿（Codex 第 4 輪）
  const generalSince = new Date(now - GENERAL_QUERY_WITHIN_MS).toISOString()
  let confirming: Query = base().eq('status', 'pending').is('anomaly', null)
    .lte('returned_at', new Date(now - CONFIRMING_QUERY_MINUTES[0]! * 60e3).toISOString())
    .gt('created_at', generalSince)
    .lt('query_count', CONFIRMING_QUERY_MINUTES.length).eq('booking.status', 'payment_confirming')
  // 預約已失效、已取消（F4：取消待付款後才付款、通知沒到）、已由別筆付款成立（F3：兩個分頁都刷了卡、第二筆通知沒到）：
  // 付款還沒結果、還沒查滿 2 次，從付款建立起第 20、40 分鐘查
  let followUp: Query = base().eq('status', 'pending').is('anomaly', null)
    .lte('created_at', new Date(now - EXPIRED_QUERY_MINUTES[0]! * 60e3).toISOString())
    .gt('created_at', generalSince)
    .lt('query_count', EXPIRED_QUERY_MINUTES.length)
    .in('booking.status', ['expired', 'cancelled', 'paid', 'cancelling', 'refund_pending'])
  // 對帳：還是待付款或付款失敗、建立 2 小時以上、還沒對帳滿 2 次。不設時間上限：排程停擺很久之後恢復，還是接得上、
  // 最後轉人工（Codex 第 5 輪）；021 以前的舊付款套用時已經標成對帳過了
  let reconcile: Query = base().in('status', ['pending', 'failed']).is('anomaly', null)
    .lt('reconcile_count', RECONCILE_MINUTES.length)
    .lte('created_at', new Date(now - RECONCILE_MINUTES[0]! * 60e3).toISOString())
  const narrow = (q: Query): Query => {
    let r = q
    if (scope.skipTestAccounts) r = r.eq('booking.user.is_test', false)
    if (scope.bookingIds) r = r.in('booking_id', scope.bookingIds)
    return r.order('last_queried_at', { ascending: true, nullsFirst: true }).order('id').limit(BATCH)
  }
  confirming = narrow(confirming)
  followUp = narrow(followUp)
  reconcile = narrow(reconcile)
  const [a, b, c] = await Promise.all([confirming, followUp, reconcile])
  if (a.error) dbError('cron.payments.confirming', a.error)
  if (b.error) dbError('cron.payments.follow-up', b.error)
  if (c.error) dbError('cron.payments.reconcile', c.error)

  const strip = ({ booking: _, ...p }: (typeof a.data)[number]) => p
  // 預約在付款確認中，但這筆是另開分頁、期限過了才導回的：不能延長保留，照「預約已失效」的時程查（015）
  const inTime: typeof a.data = []
  const lateOnConfirming: typeof a.data = []
  for (const p of a.data) {
    try {
      if (isInTimeReturn(p.returned_at!, p.booking.expires_at)) inTime.push(p)
      else if (p.query_count < EXPIRED_QUERY_MINUTES.length) lateOnConfirming.push(p)
    }
    catch (e) {
      console.error('[cron] payment', p.id, e) // 時間格式異常只跳過這一筆
    }
  }
  // 同一筆可能被兩個查詢撈到（中間狀態剛好改變）：只留一次，同一輪不重複問綠界。
  // 先看到了查詢時間沒有，再去重複、一般查詢優先：一般查詢還沒到時間的，不能擋住已經到時間的對帳（Codex 第 4 輪）
  const seen = new Set<number>()
  return [
    ...b.data.map(p => ({ ...strip(p), kind: 'expired' as const })),
    ...inTime.map(p => ({ ...strip(p), kind: 'confirming' as const })),
    ...lateOnConfirming.map(p => ({ ...strip(p), kind: 'expired' as const })),
    ...c.data.map(p => ({ ...strip(p), kind: 'reconcile' as const })),
  ].filter(p => isQueryDue(p)).filter(p => !seen.has(p.id) && (seen.add(p.id), true))
}
