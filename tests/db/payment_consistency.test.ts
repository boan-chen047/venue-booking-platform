import { randomBytes, randomUUID } from 'node:crypto'
import { Client, type QueryResultRow } from 'pg'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// 第 21 支 migration（12/07 付款、退款、綠界的一致性修正）。F 編號對照 migration 開頭的說明。
// 單一連線的案例包在交易裡、做完回滾；兩個連線的案例要先提交資料，afterEach 只刪這次建立的會員相關資料。
const connectionString = process.env.DATABASE_URL

type Booking = { id: number, amount: number }
type Payment = { id: number, tradeNo: string }
type PaidResult = { result: string, booking_id: number, receipt_no?: string }

const BANK = '004' // 台灣銀行，帳號 12 碼（004 migration）
const ACCOUNT = '123456789012'

/** 核實金額不符，交易編號用付款上現在記的（管理者畫面上看到的就是它） */
const ACCEPT_CURRENT = "select public.admin_accept_mismatch($1, $2, $3, (select coalesce(ecpay_trade_no, '') from public.payments where id = $2))"

function newClient() {
  return new Client({
    connectionString,
    connectionTimeoutMillis: 3_000,
    lock_timeout: 6_000,
    statement_timeout: 8_000,
    query_timeout: 10_000,
  })
}

async function row<T extends QueryResultRow>(client: Client, sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await client.query<T>(sql, params)
  const result = rows[0]
  if (!result) throw new Error('找不到測試預期的資料列')
  return result
}

async function value<T>(client: Client, sql: string, params: unknown[] = []): Promise<T> {
  return (await row<{ value: T }>(client, sql, params)).value
}

/** 資料庫丟出的錯誤訊息（例如 INVALID_STATE），沒丟就回 ok */
function outcome(p: Promise<unknown>) {
  return p.then(() => 'ok', (e: { message?: string }) => e.message ?? String(e))
}

describe.skipIf(!connectionString)('付款、退款的一致性（第 21 支 migration）', () => {
  let db: Client
  let connected: boolean
  let userIds: string[]
  let nextSlot = 0

  beforeEach(async () => {
    userIds = []
    connected = false
    db = newClient()
    await db.connect()
    connected = true
  })

  afterEach(async () => {
    try {
      if (connected && userIds.length > 0) {
        await db.query(`
          delete from public.refunds where booking_id in (select id from public.bookings where user_id = any($1::bigint[]))
        `, [userIds])
        await db.query(`
          delete from public.payments where booking_id in (select id from public.bookings where user_id = any($1::bigint[]))
        `, [userIds])
        await db.query('delete from public.bookings where user_id = any($1::bigint[])', [userIds])
        await db.query('delete from public.users where id = any($1::bigint[])', [userIds])
      }
    } finally {
      await db.end()
    }
  }, 20_000)

  async function newUser() {
    const id = await value<string>(db, `
      insert into public.users (line_user_id, line_display_name, name, phone, privacy_agreed_at)
      values ($1, '資料庫測試', '資料庫測試', '0910000021', now())
      returning id as value
    `, [`dbtest-${randomUUID()}`])
    userIds.push(id)
    return id
  }

  async function newAdmin() {
    const id = await newUser()
    await db.query("update public.users set role = 'admin' where id = $1", [id])
    return id
  }

  function book(userId: string, hours = 1) {
    const slot = nextSlot++
    // 跟 payment_edge_cases 錯開日期（從第 10 天起），兩個檔案不會搶同一個時段
    const venueOffset = slot % 6
    const dayOffset = 10 + Math.floor(slot / 36)
    const hour = 9 + 2 * (Math.floor(slot / 6) % 6)
    return value<Booking>(db, `
      select public.create_booking(
        $1,
        (select id from public.venues where is_active order by id limit 1 offset $2),
        (now() at time zone 'Asia/Taipei')::date + $3::int,
        $4,
        $5
      ) as value
    `, [userId, venueOffset, dayOffset, hour, hours])
  }

  /** 另一位會員訂同一個場地、同一個時段 */
  function bookSameSlot(userId: string, other: Booking) {
    return value<Booking>(db, `
      select public.create_booking($1, venue_id, date, start_hour::int, hours::int) as value
        from public.bookings where id = $2
    `, [userId, other.id])
  }

  async function startPayment(userId: string, booking: Booking): Promise<Payment> {
    const tradeNo = `DB${randomBytes(9).toString('hex')}`
    const { payment_id: id } = await value<{ payment_id: number }>(
      db, 'select public.start_payment($1, $2, $3) as value', [userId, booking.id, tradeNo],
    )
    return { id, tradeNo }
  }

  function markReturned(payment: Payment) {
    return db.query('select public.mark_payment_returned($1)', [payment.tradeNo])
  }

  function markFailed(payment: Payment) {
    return db.query('select public.mark_payment_failed($1, $2)', [payment.tradeNo, `F${payment.id}`])
  }

  function finish(payment: Payment, queryCount: number) {
    return value<{ counted: boolean, expired: boolean }>(
      db, 'select public.finish_confirming_query($1, $2) as value', [payment.id, queryCount],
    )
  }

  function markPaid(client: Client, payment: Payment, amount: number) {
    return value<PaidResult>(client, `
      select public.mark_paid($1, $2, $3, 'Credit_CreditCard', null) as value
    `, [payment.tradeNo, amount, `E${payment.id}`])
  }

  function expire(booking: Booking) {
    return db.query('select public.expire_booking($1)', [booking.id])
  }

  async function makeOverdue(booking: Booking) {
    await db.query(`
      update public.bookings set expires_at = now() - interval '1 second', created_at = now() - interval '16 minutes' where id = $1
    `, [booking.id])
  }

  function setReturnBeforeDeadline(payment: Payment) {
    return db.query(`
      update public.payments p set returned_at = b.expires_at - interval '1 second'
        from public.bookings b where p.booking_id = b.id and p.id = $1
    `, [payment.id])
  }

  function bookingState(booking: Booking) {
    return row<{ status: string, unpaid_counted: boolean, slot_count: number, confirmed: boolean }>(db, `
      select b.status, b.unpaid_counted, b.confirmed_at is not null as confirmed,
             (select count(*)::int from public.booking_slots where booking_id = b.id) as slot_count
        from public.bookings b where b.id = $1
    `, [booking.id])
  }

  function paymentState(payment: Payment) {
    return row<{
      status: string, extra_reason: string | null, anomaly: string | null, received_amount: number | null,
      receipt_no: string | null, query_count: number, returned: boolean
    }>(db, `
      select status, extra_reason, anomaly, received_amount, receipt_no, query_count, returned_at is not null as returned
        from public.payments where id = $1
    `, [payment.id])
  }

  function userState(userId: string) {
    return row<{
      unpaid_count: number, banned_until: Date | null, ban_reason: string | null,
      unpaid_ban_month: string | null, replaced_ban_until: Date | null
    }>(db, `
      select unpaid_count, banned_until, ban_reason, unpaid_ban_month, replaced_ban_until from public.users where id = $1
    `, [userId])
  }

  /** 建一筆已付款成立的預約 */
  async function paidBooking(userId: string) {
    const booking = await book(userId)
    const payment = await startPayment(userId, booking)
    expect(await markPaid(db, payment, booking.amount)).toMatchObject({ result: 'paid' })
    return { booking, payment }
  }

  function cancelPaid(userId: string, booking: Booking) {
    return value<{ refund_id: number }>(db, `
      select public.cancel_booking($1, $2, $3, $4, '****9012') as value
    `, [userId, booking.id, BANK, ACCOUNT])
  }

  function cancelPending(client: Client, userId: string, booking: Booking) {
    return client.query('select public.cancel_booking($1, $2, null, null, null)', [userId, booking.id])
  }

  /** 在單一連線的交易裡跑一個預期會失敗的呼叫：包在 savepoint 裡，失敗後交易還能繼續用。回傳錯誤訊息（沒失敗回 ok） */
  async function errorOf(sql: string, params: unknown[]) {
    await db.query('savepoint expect_error')
    const message = await outcome(db.query(sql, params))
    await db.query('rollback to savepoint expect_error')
    return message
  }

  /** 建 n 筆已經過了付款期限、排程還沒處理的待付款（各開了一筆付款）。逐筆改成過期，才不會撞到「待付款最多 2 筆」 */
  async function overdueBookings(userId: string, n: number) {
    const list: { booking: Booking, payment: Payment }[] = []
    for (let i = 0; i < n; i++) {
      const booking = await book(userId)
      list.push({ booking, payment: await startPayment(userId, booking) })
      await makeOverdue(booking)
    }
    return list
  }

  function refundState(refundId: number) {
    return row<{ status: string, reason: string, amount: number, refund_receipt_no: string | null }>(db, `
      select status, reason, amount, refund_receipt_no from public.refunds where id = $1
    `, [refundId])
  }

  describe('單一連線', () => {
    beforeEach(async () => {
      await db.query('begin')
    })

    afterEach(async () => {
      userIds = []
      if (connected) await db.query('rollback')
    })

    it.each([
      'public.has_waiting_payment(bigint, bigint, timestamptz)',
      'public.settle_confirming_booking(bigint, bigint)',
      'public.count_payment_query(bigint, integer, uuid)',
      'public.note_unknown_query(bigint, uuid)',
      'public.finish_reconcile(bigint, integer, boolean, uuid)',
      'public.mark_paid(text, integer, text, text, timestamptz)',
      'public.admin_accept_mismatch(bigint, bigint, integer, text)',
      'public.create_extra_refund(bigint, bigint, text, text, text)',
      'public.complete_refund(bigint, text, bigint)',
      'public.fail_refund(bigint, text, bigint)',
      'public.mark_refund_confirming(bigint)',
      'public.touch_refund_check(bigint)',
      'public.retry_refund(bigint, bigint)',
    ])('%s 只允許 service_role 執行', async (signature) => {
      const privileges = await row<{ anon: boolean, authenticated: boolean, service_role: boolean }>(db, `
        select has_function_privilege('anon', $1::text, 'EXECUTE') as anon,
               has_function_privilege('authenticated', $1::text, 'EXECUTE') as authenticated,
               has_function_privilege('service_role', $1::text, 'EXECUTE') as service_role
      `, [signature])
      expect(privileges).toEqual({ anon: false, authenticated: false, service_role: true })
    })

    // F1：金額不符在入帳的同一個交易裡記下來；不再被查詢、不擋預約收尾；管理者核實後退回實收金額
    it('金額不符：記在付款上、預約退回待付款，核實後可以退回實收金額', async () => {
      const userId = await newUser()
      const adminId = await newAdmin()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      await markReturned(payment)
      expect(await bookingState(booking)).toMatchObject({ status: 'payment_confirming' })

      expect(await markPaid(db, payment, booking.amount - 1)).toEqual({ result: 'amount_mismatch', booking_id: booking.id })
      expect(await paymentState(payment)).toMatchObject({
        status: 'pending', anomaly: 'amount_mismatch', received_amount: booking.amount - 1, receipt_no: null,
      })
      // 唯一在等的付款確定不成立、期限還沒到：退回待付款，顧客可以再付一次
      expect(await bookingState(booking)).toMatchObject({ status: 'pending', slot_count: 1 })
      // 不再被查詢、不會被失敗通知改掉
      expect(await finish(payment, 0)).toEqual({ counted: false, expired: false })
      await markFailed(payment)
      expect(await paymentState(payment)).toMatchObject({ status: 'pending', anomaly: 'amount_mismatch' })

      // 顧客在核實前不能申請退款
      expect(await errorOf("select public.create_extra_refund($1, $2, $3, $4, '****9012')", [userId, payment.id, BANK, ACCOUNT]))
        .toBe('INVALID_STATE')
      expect(await errorOf(ACCEPT_CURRENT, [userId, payment.id, booking.amount - 1])).toBe('FORBIDDEN')
      // 實收金額跟管理者畫面上核對的不一樣（核對後被別的通知改掉）：擋下來
      expect(await errorOf(ACCEPT_CURRENT, [adminId, payment.id, booking.amount - 2])).toBe('INVALID_STATE')

      await db.query(ACCEPT_CURRENT, [adminId, payment.id, booking.amount - 1])
      expect(await paymentState(payment)).toMatchObject({ status: 'paid', extra_reason: 'amount_mismatch', receipt_no: null })
      expect(await value<number>(db, `
        select count(*)::int as value from public.audit_logs where action = 'accept_mismatch' and target_id = $1 and admin_id = $2
      `, [payment.id, adminId])).toBe(1)
      expect(await bookingState(booking)).toMatchObject({ status: 'pending', slot_count: 1 })

      const refund = await value<{ refund_id: number, amount: number }>(db, `
        select public.create_extra_refund($1, $2, $3, $4, '****9012') as value
      `, [userId, payment.id, BANK, ACCOUNT])
      expect(refund.amount).toBe(booking.amount - 1)
      expect(await refundState(refund.refund_id)).toMatchObject({ status: 'processing', reason: 'extra_payment', amount: booking.amount - 1 })
    })

    // agy 第 3 輪：綠界給的金額不是正數（空的、不是整數，後端轉成 -1）以前會撞實收金額的檢查、整筆回滾、異常記不下來
    it.each([0, -1])('綠界給的金額是 %s：照樣記成金額不符、實收不明，不能直接核實', async (amount) => {
      const userId = await newUser()
      const adminId = await newAdmin()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      expect(await markPaid(db, payment, amount)).toEqual({ result: 'amount_mismatch', booking_id: booking.id })
      expect(await paymentState(payment)).toMatchObject({ status: 'pending', anomaly: 'amount_mismatch', received_amount: null })
      expect(await errorOf(ACCEPT_CURRENT, [adminId, payment.id, booking.amount])).toBe('INVALID_STATE')
    })

    // Codex 第 3 輪：先被標失敗、補查才發現扣了款而且金額不符，管理者要能核實
    it('付款失敗後才查到金額不符，管理者可以核實並退款', async () => {
      const userId = await newUser()
      const adminId = await newAdmin()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      await markFailed(payment)
      expect(await markPaid(db, payment, booking.amount + 50)).toMatchObject({ result: 'amount_mismatch' })
      expect(await paymentState(payment)).toMatchObject({ status: 'failed', anomaly: 'amount_mismatch', received_amount: booking.amount + 50 })

      await db.query(ACCEPT_CURRENT, [adminId, payment.id, booking.amount + 50])
      expect(await paymentState(payment)).toMatchObject({ status: 'paid', extra_reason: 'amount_mismatch' })
      const refund = await value<{ amount: number }>(db, `
        select public.create_extra_refund($1, $2, $3, $4, '****9012') as value
      `, [userId, payment.id, BANK, ACCOUNT])
      expect(refund.amount).toBe(booking.amount + 50)
    })

    // Codex 第 3 輪：舊的異常金額不能拿來退款
    it('先記過金額不符、後來以正確金額入帳成重複付款，退的是付款金額不是舊的異常金額', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const first = await startPayment(userId, booking)
      const second = await startPayment(userId, booking)
      await markPaid(db, second, booking.amount + 999)
      expect(await markPaid(db, first, booking.amount)).toMatchObject({ result: 'paid' })
      expect(await markPaid(db, second, booking.amount)).toMatchObject({ result: 'duplicate_paid' })

      const refund = await value<{ amount: number }>(db, `
        select public.create_extra_refund($1, $2, $3, $4, '****9012') as value
      `, [userId, second.id, BANK, ACCOUNT])
      expect(refund.amount).toBe(booking.amount)
    })

    // agy 第 3 輪：兩筆都在期限內導回、都金額不符，預約不能卡在付款確認中
    it('兩筆期限內導回的付款都金額不符，預約退回待付款，不會卡在付款確認中', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const first = await startPayment(userId, booking)
      const second = await startPayment(userId, booking)
      await markReturned(first)
      await markReturned(second)
      await markPaid(db, first, booking.amount + 1)
      expect(await bookingState(booking)).toMatchObject({ status: 'payment_confirming' })
      await markPaid(db, second, booking.amount + 2)
      expect(await bookingState(booking)).toMatchObject({ status: 'pending', slot_count: 1 })
    })

    // agy 第 4 輪：以正確金額入帳時清掉舊的異常與實收金額，報表、退款才不會用到舊數字
    it('先記過金額不符、後來以正確金額入帳，舊的異常和實收金額清掉', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      await markPaid(db, payment, booking.amount + 500)
      expect(await markPaid(db, payment, booking.amount)).toMatchObject({ result: 'paid' })
      expect(await paymentState(payment)).toMatchObject({ status: 'paid', anomaly: null, received_amount: null, extra_reason: null })
    })

    // Codex 第 4 輪：後到的無效金額不清掉之前記下的有效金額
    it('記過有效的實收金額後又收到無效金額，保留之前的實收金額', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      await markPaid(db, payment, booking.amount + 500)
      await markPaid(db, payment, -1)
      expect(await paymentState(payment)).toMatchObject({ anomaly: 'amount_mismatch', received_amount: booking.amount + 500 })
    })

    // Codex 第 4 輪：對帳標需人工對帳時，預約如果因為這筆還在付款確認中，要收尾、釋放時段
    it('付款確認中的付款對帳後標需人工對帳，預約付款確認逾時、釋放時段、不記未付款', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      await markReturned(payment)
      await makeOverdue(booking)
      await setReturnBeforeDeadline(payment)
      expect(await bookingState(booking)).toMatchObject({ status: 'payment_confirming' })

      await db.query('select public.finish_reconcile($1, 0, true)', [payment.id])
      expect(await bookingState(booking)).toMatchObject({ status: 'payment_confirming' })
      await db.query('select public.finish_reconcile($1, 1, true)', [payment.id])
      expect(await paymentState(payment)).toMatchObject({ anomaly: 'unresolved' })
      expect(await bookingState(booking)).toMatchObject({ status: 'expired', slot_count: 0, unpaid_counted: false })
      expect(await userState(userId)).toMatchObject({ unpaid_count: 0 })
    })

    // Codex 第 5 輪：實收金額和綠界交易編號是同一份證據
    it('無效金額不換掉之前的交易編號；核實時交易編號不同就擋下', async () => {
      const userId = await newUser()
      const adminId = await newAdmin()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      await db.query(`select public.mark_paid($1, $2, 'TRADE-A', 'Credit_CreditCard', null)`, [payment.tradeNo, booking.amount + 5])
      await db.query(`select public.mark_paid($1, -1, 'TRADE-B', 'Credit_CreditCard', null)`, [payment.tradeNo])
      expect(await value<string>(db, 'select ecpay_trade_no as value from public.payments where id = $1', [payment.id])).toBe('TRADE-A')
      expect(await errorOf('select public.admin_accept_mismatch($1, $2, $3, $4)', [adminId, payment.id, booking.amount + 5, 'TRADE-B'])).toBe('INVALID_STATE')
      await db.query('select public.admin_accept_mismatch($1, $2, $3, $4)', [adminId, payment.id, booking.amount + 5, 'TRADE-A'])
      expect(await paymentState(payment)).toMatchObject({ status: 'paid', extra_reason: 'amount_mismatch' })
    })

    // Codex 第 5 輪：領取過期、被下一輪接手之後，舊一輪的結果寫不回去
    it('領取識別值不同的寫回被擋下，不會用舊結果讓預約失效', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      await markReturned(payment)
      await db.query(`update public.payments set query_count = 2, lease_token = '00000000-0000-0000-0000-00000000000b' where id = $1`, [payment.id])

      const stale = await value<{ counted: boolean }>(db, `select public.finish_confirming_query($1, 2, '00000000-0000-0000-0000-00000000000a') as value`, [payment.id])
      expect(stale).toEqual({ counted: false, expired: false })
      expect(await value<boolean>(db, `select public.count_payment_query($1, 2, '00000000-0000-0000-0000-00000000000a') as value`, [payment.id])).toBe(false)
      expect(await value<boolean>(db, `select public.note_unknown_query($1, '00000000-0000-0000-0000-00000000000a') as value`, [payment.id])).toBe(false)
      expect(await bookingState(booking)).toMatchObject({ status: 'payment_confirming', slot_count: 1 })
      expect(await paymentState(payment)).toMatchObject({ query_count: 2 })

      const fresh = await value<{ counted: boolean }>(db, `select public.finish_confirming_query($1, 2, '00000000-0000-0000-0000-00000000000b') as value`, [payment.id])
      expect(fresh).toEqual({ counted: true, expired: true })
    })

    it('金額不符的付款被導回，只記導回時間，不讓預約進入付款確認中', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      await markPaid(db, payment, booking.amount + 100)
      await markReturned(payment)
      expect(await paymentState(payment)).toMatchObject({ returned: true, anomaly: 'amount_mismatch' })
      expect(await bookingState(booking)).toMatchObject({ status: 'pending' })
    })

    // F3：同一預約第二筆付款也成功：入帳、標成重複付款；退款成功只改這筆付款，不動預約
    it('重複付款：照樣入帳，退款成功後預約照常，之後取消一樣退成立用的那筆', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const first = await startPayment(userId, booking)
      const second = await startPayment(userId, booking)
      expect(await markPaid(db, first, booking.amount)).toMatchObject({ result: 'paid' })
      const dup = await markPaid(db, second, booking.amount)
      expect(dup).toMatchObject({ result: 'duplicate_paid', receipt_no: expect.stringMatching(/^R/) })
      expect(await markPaid(db, second, booking.amount)).toMatchObject({ result: 'already_paid', receipt_no: dup.receipt_no })
      expect(await paymentState(second)).toMatchObject({ status: 'paid', extra_reason: 'duplicate' })

      // 預約的退款（create_refund）不能拿來退重複付款；另一位會員也不能替他申請
      expect(await errorOf("select public.create_refund($1, $2, $3, $4, '****9012')", [userId, booking.id, BANK, ACCOUNT]))
        .toBe('INVALID_STATE')
      const stranger = await newUser()
      expect(await errorOf("select public.create_extra_refund($1, $2, $3, $4, '****9012')", [stranger, second.id, BANK, ACCOUNT]))
        .toBe('NOT_FOUND')

      const { refund_id: refundId } = await value<{ refund_id: number }>(db, `
        select public.create_extra_refund($1, $2, $3, $4, '****9012') as value
      `, [userId, second.id, BANK, ACCOUNT])
      // 同一筆還有沒結束的退款時不能再申請
      expect(await errorOf("select public.create_extra_refund($1, $2, $3, $4, '****9012')", [userId, second.id, BANK, ACCOUNT]))
        .toBe('INVALID_STATE')

      const done = await value<{ result: string, receipt_no: string }>(db, `select public.complete_refund($1, 'T1') as value`, [refundId])
      expect(done).toMatchObject({ result: 'succeeded', receipt_no: expect.stringMatching(/^F/) })
      expect(await value<{ result: string }>(db, `select public.complete_refund($1, 'T1') as value`, [refundId]))
        .toMatchObject({ result: 'already' })
      expect(await paymentState(second)).toMatchObject({ status: 'refunded' })
      expect(await paymentState(first)).toMatchObject({ status: 'paid' })
      expect(await bookingState(booking)).toMatchObject({ status: 'paid', slot_count: 1 })

      // 原本的預約照常可以取消，退的是成立用的那筆
      const { refund_id: cancelRefund } = await cancelPaid(userId, booking)
      expect(Number(await value<string>(db, 'select payment_id as value from public.refunds where id = $1', [cancelRefund]))).toBe(Number(first.id))
    })

    // F5：晚到的付款撞上別人「已過期、排程還沒清」的保留：先清掉它，再寫時段
    it('晚到的付款先清掉占著時段的過期待付款，再讓自己的預約成立', async () => {
      const lateUser = await newUser()
      const holder = await newUser()
      const booking = await book(lateUser)
      const payment = await startPayment(lateUser, booking)
      await makeOverdue(booking)
      await expire(booking)
      expect(await userState(lateUser)).toMatchObject({ unpaid_count: 1 })

      const other = await bookSameSlot(holder, booking)
      await makeOverdue(other) // 已過期、排程還沒處理
      expect(await bookingState(other)).toMatchObject({ status: 'pending', slot_count: 1 })

      expect(await markPaid(db, payment, booking.amount)).toMatchObject({ result: 'paid' })
      expect(await bookingState(booking)).toMatchObject({ status: 'paid', slot_count: 1, unpaid_counted: false, confirmed: true })
      expect(await bookingState(other)).toMatchObject({ status: 'expired', slot_count: 0, unpaid_counted: true })
      expect(await userState(lateUser)).toMatchObject({ unpaid_count: 0 })
      expect(await userState(holder)).toMatchObject({ unpaid_count: 1 })
    })

    it('占著時段的是還在期限內的待付款，晚到的付款改成待退款', async () => {
      const lateUser = await newUser()
      const holder = await newUser()
      const booking = await book(lateUser)
      const payment = await startPayment(lateUser, booking)
      await makeOverdue(booking)
      await expire(booking)
      const other = await bookSameSlot(holder, booking)

      expect(await markPaid(db, payment, booking.amount)).toMatchObject({ result: 'refund_pending' })
      expect(await bookingState(other)).toMatchObject({ status: 'pending', slot_count: 1 })
    })

    // F7：剛過期、排程還沒處理的待付款：時段還在自己手上，直接成立，不先記一次未付款
    it('剛過期還沒被排程處理的待付款入帳，直接成立、不記未付款次數', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      await makeOverdue(booking)

      expect(await markPaid(db, payment, booking.amount)).toMatchObject({ result: 'paid' })
      expect(await bookingState(booking)).toMatchObject({ status: 'paid', slot_count: 1, unpaid_counted: false })
      expect(await userState(userId)).toMatchObject({ unpaid_count: 0, banned_until: null })
    })

    // F7：未付款禁約蓋掉「取消太多次」的禁約，扣回解除時還原
    it('未付款禁約蓋掉取消過多的禁約，補付解除後還原取消過多的禁約', async () => {
      const userId = await newUser()
      const overdue = await overdueBookings(userId, 3)
      const cancelUntil = await value<Date>(db, `
        update public.users set banned_until = now() + interval '3 days', ban_reason = 'cancel_limit' where id = $1
        returning banned_until as value
      `, [userId])
      for (const { booking } of overdue) await expire(booking)
      expect(await userState(userId)).toMatchObject({
        unpaid_count: 3, ban_reason: 'unpaid', replaced_ban_until: cancelUntil,
      })

      const last = overdue[2]!
      expect(await markPaid(db, last.payment, last.booking.amount)).toMatchObject({ result: 'paid' })
      expect(await userState(userId)).toMatchObject({
        unpaid_count: 2, banned_until: cancelUntil, ban_reason: 'cancel_limit', unpaid_ban_month: null, replaced_ban_until: null,
      })
    })

    // F7：每次扣回都重新算那個月還夠不夠 3 次（以前只有「造成禁約的那筆」扣回才會解除）
    it('四次未付款，補付造成禁約的第 3 筆保留禁約，再補付第 4 筆才解除', async () => {
      const userId = await newUser()
      const overdue = await overdueBookings(userId, 4)
      for (const { booking } of overdue) await expire(booking)
      const banned = await userState(userId)
      expect(banned).toMatchObject({ unpaid_count: 4, ban_reason: 'unpaid', banned_until: expect.any(Date) })

      const [, , third, fourth] = overdue
      await markPaid(db, third!.payment, third!.booking.amount)
      expect(await userState(userId)).toMatchObject({ unpaid_count: 3, banned_until: banned.banned_until })

      await markPaid(db, fourth!.payment, fourth!.booking.amount)
      expect(await userState(userId)).toMatchObject({ unpaid_count: 2, banned_until: null, ban_reason: null })
    })

    // F6：兩筆期限內導回，一筆查滿 3 次，另一筆失敗時期限已過：付款確認逾時（不記未付款），不退回待付款
    it('一筆查滿 3 次、另一筆在期限後失敗，預約付款確認逾時且不記未付款', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const first = await startPayment(userId, booking)
      const second = await startPayment(userId, booking)
      await markReturned(first)
      await markReturned(second)
      for (const n of [0, 1, 2]) await finish(first, n)
      expect(await bookingState(booking)).toMatchObject({ status: 'payment_confirming' })
      await makeOverdue(booking)
      await setReturnBeforeDeadline(first)
      await setReturnBeforeDeadline(second)

      await markFailed(second)
      expect(await bookingState(booking)).toMatchObject({ status: 'expired', slot_count: 0, unpaid_counted: false })
      expect(await userState(userId)).toMatchObject({ unpaid_count: 0 })
    })

    // F18：取消待付款之後才收到付款（變成待退款）的那筆，不會讓「今天取消幾次」重新起算
    it('取消後才入帳的待退款不重設今天的取消次數，真正成立的預約才會', async () => {
      const userId = await newUser()
      // 待付款最多同時 2 筆（PENDING_LIMIT），訂一筆取消一筆
      const bookings: Booking[] = []
      let latePayment: Payment | undefined
      for (let i = 0; i < 3; i++) {
        const b = await book(userId)
        if (i === 2) latePayment = await startPayment(userId, b)
        await cancelPending(db, userId, b)
        bookings.push(b)
      }
      expect(await value<number>(db, 'select public.pending_cancels_today($1) as value', [userId])).toBe(3)

      expect(await markPaid(db, latePayment!, bookings[2]!.amount)).toMatchObject({ result: 'refund_pending' })
      expect(await bookingState(bookings[2]!)).toMatchObject({ status: 'refund_pending', confirmed: false })
      expect(await value<number>(db, 'select public.pending_cancels_today($1) as value', [userId])).toBe(3)

      await paidBooking(userId)
      expect(await value<number>(db, 'select public.pending_cancels_today($1) as value', [userId])).toBe(0)
    })

    // F19：收據編號第 10000 張起保留完整數字（以前截成 1000，撞到同一天第 1000 張）
    it('收據編號超過 9999 不會被截斷', async () => {
      const userId = await newUser()
      const { payment } = await paidBooking(userId)
      const head = await value<string>(db, `select 'R' || to_char(now() at time zone 'Asia/Taipei', 'YYYYMMDD') || '-' as value`)
      await db.query('update public.payments set receipt_no = $2 where id = $1', [payment.id, `${head}9999`])
      expect(await value<string>(db, "select public.next_receipt_no('R') as value")).toBe(`${head}10000`)
      await db.query('update public.payments set receipt_no = $2 where id = $1', [payment.id, `${head}10000`])
      expect(await value<string>(db, "select public.next_receipt_no('R') as value")).toBe(`${head}10001`)
    })

    it('查詢計次：不認得的代碼第 3 次才算、次數不同不重複加、對帳第 2 次仍不明才標人工對帳', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)

      expect(await value<boolean>(db, 'select public.note_unknown_query($1) as value', [payment.id])).toBe(false)
      expect(await value<boolean>(db, 'select public.note_unknown_query($1) as value', [payment.id])).toBe(false)
      expect(await value<boolean>(db, 'select public.note_unknown_query($1) as value', [payment.id])).toBe(true)

      expect(await value<boolean>(db, 'select public.count_payment_query($1, 0) as value', [payment.id])).toBe(true)
      expect(await value<boolean>(db, 'select public.count_payment_query($1, 0) as value', [payment.id])).toBe(false)
      expect(await paymentState(payment)).toMatchObject({ query_count: 1 })

      expect(await value<boolean>(db, 'select public.finish_reconcile($1, 0, true) as value', [payment.id])).toBe(true)
      expect(await paymentState(payment)).toMatchObject({ anomaly: null })
      expect(await value<boolean>(db, 'select public.finish_reconcile($1, 0, true) as value', [payment.id])).toBe(false)
      expect(await value<boolean>(db, 'select public.finish_reconcile($1, 1, true) as value', [payment.id])).toBe(true)
      expect(await paymentState(payment)).toMatchObject({ anomaly: 'unresolved' })
    })

    it('對帳時綠界明確說沒付、也沒導回過的，安靜結束不標人工對帳', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      await db.query('select public.finish_reconcile($1, 0, false)', [payment.id])
      await db.query('select public.finish_reconcile($1, 1, false)', [payment.id])
      expect(await paymentState(payment)).toMatchObject({ anomaly: null })
    })

    // F12、F13：退款查詢結果帶管理者編號時寫操作紀錄；非管理者整筆不成立
    it('後台重新查詢：重轉、退款失敗都在同一個交易寫操作紀錄', async () => {
      const userId = await newUser()
      const adminId = await newAdmin()
      const { booking } = await paidBooking(userId)
      const { refund_id: refundId } = await cancelPaid(userId, booking)
      expect(await value<boolean>(db, 'select public.mark_refund_confirming($1) as value', [refundId])).toBe(true)
      expect(await value<boolean>(db, 'select public.mark_refund_confirming($1) as value', [refundId])).toBe(false)

      expect(await errorOf('select public.retry_refund($1, $2)', [refundId, userId])).toBe('FORBIDDEN')

      const newId = await value<number>(db, 'select public.retry_refund($1, $2) as value', [refundId, adminId])
      expect(await refundState(refundId)).toMatchObject({ status: 'failed' })
      expect(await refundState(newId)).toMatchObject({ status: 'processing', reason: 'customer_cancel' })

      await db.query('select public.mark_refund_confirming($1)', [newId])
      expect(await value<boolean>(db, "select public.fail_refund($1, 'invalid_account', $2) as value", [newId, adminId])).toBe(true)
      expect(await value<boolean>(db, "select public.fail_refund($1, 'invalid_account', $2) as value", [newId, adminId])).toBe(false)
      expect(await value<number>(db, `
        select count(*)::int as value from public.audit_logs where action = 'refund_recheck' and target_id = any($1::bigint[])
      `, [[refundId, newId]])).toBe(2)
      expect(await bookingState(booking)).toMatchObject({ status: 'cancelling' })
    })
  })

  async function withBlocked<A, B>(
    runA: (waitForB: () => Promise<void>) => Promise<A>,
    runB: (client: Client) => Promise<B>,
  ) {
    const second = newClient()
    try {
      await second.connect()
      const pid = await value<number>(second, 'select pg_backend_pid() as value')
      await db.query('begin isolation level read committed')
      let pending: Promise<B> | undefined
      let committed = false
      try {
        const resultA = await runA(async () => {
          pending = runB(second)
          let failure: { error: unknown } | undefined
          void pending.catch(error => { failure = { error } })
          try {
            await expect.poll(
              async () => failure !== undefined ||
                await value<boolean>(db, 'select pg_backend_pid() = any(pg_blocking_pids($1)) as value', [pid]),
              { interval: 25, timeout: 3_000, message: '確認 B 已被 A 的交易鎖住' },
            ).toBe(true)
          } catch (error) {
            throw failure ? failure.error : error
          }
          if (failure) throw failure.error
        })
        if (!pending) throw new Error('尚未送出 B 的呼叫')
        await db.query('commit')
        committed = true
        return [resultA, await pending] as const
      } catch (error) {
        if (!committed) await db.query('rollback').catch(() => {})
        throw error
      } finally {
        await pending?.catch(() => {})
      }
    } finally {
      await second.end()
    }
  }

  describe('兩個連線同時處理', () => {
    // F17：兩個分頁同時取消第 4、5 筆待付款：後到的要等會員鎖，數到 5 次，記下 3 天禁約
    it('同時取消第 4、5 筆待付款，後到的數到 5 次並禁約', async () => {
      const userId = await newUser()
      // 待付款最多同時 2 筆：前 3 筆訂一筆取消一筆，最後兩筆留著同時取消
      const bookings: Booking[] = []
      for (let i = 0; i < 3; i++) {
        const b = await book(userId)
        await cancelPending(db, userId, b)
        bookings.push(b)
      }
      for (let i = 0; i < 2; i++) bookings.push(await book(userId))

      await withBlocked(async (waitForB) => {
        await cancelPending(db, userId, bookings[3]!)
        await waitForB()
      }, client => cancelPending(client, userId, bookings[4]!))

      expect(await value<number>(db, 'select public.pending_cancels_today($1) as value', [userId])).toBe(5)
      expect(await userState(userId)).toMatchObject({ ban_reason: 'cancel_limit', banned_until: expect.any(Date) })
    }, 20_000)

    // F13：退款成功和顧客重送申請同時處理同一筆預約：都先鎖預約，不會互相等（死結），後到的看到已退款
    it('退款成功和重送退款申請同時處理，後到的申請被擋下、沒有死結', async () => {
      const userId = await newUser()
      const { booking } = await paidBooking(userId)
      const { refund_id: refundId } = await cancelPaid(userId, booking)

      const [, second] = await withBlocked(async (waitForB) => {
        await db.query("select public.complete_refund($1, 'T1')", [refundId])
        await waitForB()
      }, client => outcome(client.query("select public.create_refund($1, $2, $3, $4, '****9012')", [userId, booking.id, BANK, ACCOUNT])))

      expect(second).toBe('INVALID_STATE')
      expect(await refundState(refundId)).toMatchObject({ status: 'succeeded', refund_receipt_no: expect.stringMatching(/^F/) })
      expect(await bookingState(booking)).toMatchObject({ status: 'cancelled', slot_count: 0 })
    }, 20_000)

    // F3：同一預約兩筆付款同時入帳：一筆成立、一筆重複付款，不會兩筆都成立或互相卡住
    it('同一預約兩筆付款同時入帳，一筆成立、另一筆變成重複付款', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const first = await startPayment(userId, booking)
      const second = await startPayment(userId, booking)

      const [a, b] = await withBlocked(async (waitForB) => {
        const r = await markPaid(db, first, booking.amount)
        await waitForB()
        return r
      }, client => markPaid(client, second, booking.amount))

      expect(a).toMatchObject({ result: 'paid' })
      expect(b).toMatchObject({ result: 'duplicate_paid' })
      expect(a.receipt_no).not.toBe(b.receipt_no)
      expect(await paymentState(second)).toMatchObject({ status: 'paid', extra_reason: 'duplicate' })
      expect(await bookingState(booking)).toMatchObject({ status: 'paid', slot_count: 1 })
    }, 20_000)
  })
})
