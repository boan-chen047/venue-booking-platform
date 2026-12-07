import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Client, type QueryResultRow } from 'pg'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const connectionString = process.env.DATABASE_URL

type Booking = { id: number, amount: number }
type Payment = { id: number, tradeNo: string }
type FinishResult = { counted: boolean, expired: boolean }
type PaidResult = { result: string, booking_id: number, receipt_no: string }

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

describe.skipIf(!connectionString)('付款例外情況的資料庫函式（第 15 支 migration）', () => {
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
        // 並行測試需要先提交測試資料。只刪這次建立的會員與預約，時段由外鍵連帶刪除。
        await db.query(`
          delete from public.payments where booking_id in (
            select id from public.bookings where user_id = any($1::bigint[])
          )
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
      values ($1, '資料庫測試', '資料庫測試', '0910000000', now())
      returning id as value
    `, [`dbtest-${randomUUID()}`])
    userIds.push(id)
    return id
  }

  function book(userId: string, hours = 1) {
    const slot = nextSlot++
    // 輪流使用六個範例場地，每個起始時間間隔兩小時，避免多小時預約重疊。
    const venueOffset = slot % 6
    const dayOffset = 3 + Math.floor(slot / 36)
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

  async function startPayment(userId: string, booking: Booking): Promise<Payment> {
    const tradeNo = `DB${randomBytes(9).toString('hex')}`
    const { payment_id: id } = await value<{ payment_id: number }>(
      db, 'select public.start_payment($1, $2, $3) as value', [userId, booking.id, tradeNo],
    )
    return { id, tradeNo }
  }

  function markReturned(payment: Payment) {
    return value<string>(db, 'select public.mark_payment_returned($1) as value', [payment.tradeNo])
  }

  async function markFailed(client: Client, payment: Payment) {
    await client.query('select public.mark_payment_failed($1, $2)', [payment.tradeNo, `F${payment.id}`])
  }

  function finish(client: Client, payment: Payment, queryCount: number | null) {
    return value<FinishResult>(
      client, 'select public.finish_confirming_query($1, $2) as value', [payment.id, queryCount],
    )
  }

  function markPaid(client: Client, payment: Payment, booking: Booking, paidAt: string | null = null, amount = booking.amount) {
    return value<PaidResult>(client, `
      select public.mark_paid($1, $2, $3, 'Credit_CreditCard', $4) as value
    `, [payment.tradeNo, amount, `E${payment.id}`, paidAt])
  }

  function expire(booking: Booking) {
    return db.query('select public.expire_booking($1)', [booking.id])
  }

  function bookingState(booking: Booking) {
    return row<{ status: string, unpaid_counted: boolean, triggered_ban: boolean, slot_count: number }>(db, `
      select b.status, b.unpaid_counted, b.triggered_ban,
             (select count(*)::int from public.booking_slots where booking_id = b.id) as slot_count
        from public.bookings b where b.id = $1
    `, [booking.id])
  }

  function paymentState(payment: Payment) {
    return row<{ status: string, query_count: number, returned_in_time: boolean | null, receipt_no: string | null }>(db, `
      select p.status, p.query_count, p.returned_at < b.expires_at as returned_in_time, p.receipt_no
        from public.payments p join public.bookings b on b.id = p.booking_id
       where p.id = $1
    `, [payment.id])
  }

  function userState(userId: string) {
    return row<{ unpaid_count: number, unpaid_month: string | null, banned_until: Date | null, ban_reason: string | null }>(
      db, 'select unpaid_count, unpaid_month, banned_until, ban_reason from public.users where id = $1', [userId],
    )
  }

  async function makeOverdue(booking: Booking, previousMonth = false) {
    await db.query(`
      update public.bookings b
         set expires_at = t.deadline, created_at = t.deadline - interval '15 minutes'
        from (
          select case when $2::boolean
            then (date_trunc('month', now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei') - interval '1 second'
            else now() - interval '1 second'
          end as deadline
        ) t where b.id = $1
    `, [booking.id, previousMonth])
  }

  function setReturnRelativeToDeadline(payment: Payment, microseconds: number) {
    return db.query(`
      update public.payments p set returned_at = b.expires_at + ($2::int * interval '1 microsecond')
        from public.bookings b where p.booking_id = b.id and p.id = $1
    `, [payment.id, microseconds])
  }

  async function moveToYesterday(booking: Booking) {
    await db.query(`
      update public.bookings set date = (now() at time zone 'Asia/Taipei')::date - 1 where id = $1
    `, [booking.id])
    await db.query(`
      update public.booking_slots s set date = b.date
        from public.bookings b where s.booking_id = b.id and b.id = $1
    `, [booking.id])
  }

  function deadlineMonth(booking: Booking) {
    return value<string>(db, `
      select to_char(expires_at at time zone 'Asia/Taipei', 'YYYY-MM') as value
        from public.bookings where id = $1
    `, [booking.id])
  }

  function currentMonth() {
    return value<string>(db, "select to_char(now() at time zone 'Asia/Taipei', 'YYYY-MM') as value")
  }

  function setUnpaidCount(userId: string, count: number, month: string) {
    return db.query('update public.users set unpaid_count = $2, unpaid_month = $3 where id = $1', [userId, count, month])
  }

  describe('單一連線', () => {
    beforeEach(async () => {
      await db.query('begin')
    })

    afterEach(async () => {
      // 歸零函式會掃所有會員，回滾可還原這個測試交易裡的所有變更。
      // 這裡的資料從未提交，即使回滾失敗也交給關閉連線清理交易。
      userIds = []
      if (connected) await db.query('rollback')
    })

    // 015 新建的函式（含改簽章後重建的 mark_paid）沿用 002 的預設執行權限。
    it.each([
      'public.taipei_month(timestamptz)',
      'public.undo_unpaid_count(bigint)',
      'public.finish_confirming_query(bigint, integer, uuid)',
      'public.mark_paid(text, integer, text, text, timestamptz)',
    ])('%s 只允許 service_role 執行', async (signature) => {
      const privileges = await row<{ anon: boolean, authenticated: boolean, service_role: boolean }>(db, `
        select has_function_privilege('anon', $1::text, 'EXECUTE') as anon,
               has_function_privilege('authenticated', $1::text, 'EXECUTE') as authenticated,
               has_function_privilege('service_role', $1::text, 'EXECUTE') as service_role
      `, [signature])

      expect(privileges).toEqual({ anon: false, authenticated: false, service_role: true })
    })

    it('第 3 次查詢讓預約失效並釋放全部時段，重跑不加次數', async () => {
      const userId = await newUser()
      const booking = await book(userId, 2)
      const payment = await startPayment(userId, booking)
      await markReturned(payment)

      expect(await finish(db, payment, 0)).toEqual({ counted: true, expired: false })
      expect(await finish(db, payment, 0)).toEqual({ counted: false, expired: false })
      expect(await finish(db, payment, 1)).toEqual({ counted: true, expired: false })
      expect(await bookingState(booking)).toMatchObject({ status: 'payment_confirming', slot_count: 2 })

      expect(await finish(db, payment, 2)).toEqual({ counted: true, expired: true })
      expect(await bookingState(booking)).toEqual({
        status: 'expired', slot_count: 0, unpaid_counted: false, triggered_ban: false,
      })
      expect(await finish(db, payment, 2)).toEqual({ counted: false, expired: false })
      expect(await paymentState(payment)).toMatchObject({ query_count: 3 })
      expect(await userState(userId)).toMatchObject({ unpaid_count: 0, unpaid_month: null })
    })

    it.each([
      { when: '付款期限當下', atDeadline: true },
      { when: '付款期限之後', atDeadline: false },
    ])('$when 導回的另一筆付款維持 0 次查詢，也不擋收尾', async ({ atDeadline }) => {
      const userId = await newUser()
      const booking = await book(userId)
      const first = await startPayment(userId, booking)
      const second = await startPayment(userId, booking)
      await markReturned(first)
      await makeOverdue(booking)
      await setReturnRelativeToDeadline(first, -1)

      await markReturned(second)
      if (atDeadline) await setReturnRelativeToDeadline(second, 0)

      expect(await paymentState(second)).toMatchObject({ returned_in_time: false })
      expect(await finish(db, second, 0)).toEqual({ counted: false, expired: false })
      expect(await paymentState(second)).toMatchObject({ query_count: 0 })
      await finish(db, first, 0)
      await finish(db, first, 1)
      expect(await finish(db, first, 2)).toEqual({ counted: true, expired: true })
      expect(await bookingState(booking)).toMatchObject({ status: 'expired', slot_count: 0 })
      expect(await paymentState(second)).toMatchObject({ query_count: 0 })
    })

    // 015 L278–280：只接受 0～2；上界案例讓付款的已查次數也等於 3，隔離範圍檢查。
    it.each([null, -1, 3])('finish_confirming_query 拒絕查詢前次數 %s', async (queryCount) => {
      const userId = await newUser()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      await markReturned(payment)
      const countBefore = queryCount === 3 ? 3 : 0
      if (countBefore === 3) {
        await db.query('update public.payments set query_count = $2 where id = $1', [payment.id, countBefore])
      }

      expect(await finish(db, payment, queryCount)).toEqual({ counted: false, expired: false })
      expect(await paymentState(payment)).toMatchObject({ status: 'pending', query_count: countBefore, receipt_no: null })
      expect(await bookingState(booking)).toMatchObject({ status: 'payment_confirming', slot_count: 1 })
    })

    // 015 L281–288：待確認的付款必須還在待付款狀態，而且有導回時間。
    it.each(['已入帳', '沒有導回'])('finish_confirming_query 略過%s的付款', async (state) => {
      const userId = await newUser()
      const booking = await book(userId)
      const first = await startPayment(userId, booking)
      const payment = await startPayment(userId, booking)
      await markReturned(first)

      if (state === '已入帳') {
        await markReturned(payment)
        expect(await markPaid(db, payment, booking)).toMatchObject({ result: 'paid' })
        // 刻意留在付款確認中，讓付款狀態檢查本身攔下這次呼叫。
        await db.query("update public.bookings set status = 'payment_confirming', paid_at = null where id = $1", [booking.id])
      }
      const before = await paymentState(payment)
      expect(before).toMatchObject(state === '已入帳'
        ? { status: 'paid', returned_in_time: true, query_count: 0 }
        : { status: 'pending', returned_in_time: null, query_count: 0 })

      expect(await finish(db, payment, 0)).toEqual({ counted: false, expired: false })
      expect(await paymentState(payment)).toEqual(before)
      expect(await bookingState(booking)).toMatchObject({ status: 'payment_confirming', slot_count: 1 })
      expect(await userState(userId)).toMatchObject({ unpaid_count: 0, unpaid_month: null, banned_until: null })
    })

    it('一筆付款失敗時有另一筆期限內導回在等，預約維持付款確認中', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const first = await startPayment(userId, booking)
      const second = await startPayment(userId, booking)
      await markReturned(first)
      await markReturned(second)

      await markFailed(db, first)

      expect(await paymentState(first)).toMatchObject({ status: 'failed' })
      expect(await paymentState(second)).toMatchObject({ status: 'pending', returned_in_time: true, query_count: 0 })
      expect(await bookingState(booking)).toMatchObject({ status: 'payment_confirming', slot_count: 1 })
    })

    // 015 L249–255：把 < 改成 <= 會卡住等於期限的案例，刪除比較也會卡住期限後的案例。
    it.each([
      { when: '剛好在期限', offset: 0 },
      { when: '晚於期限 1 微秒', offset: 1 },
    ])('一筆付款失敗，另一筆$when導回時退回待付款', async ({ offset }) => {
      const userId = await newUser()
      const booking = await book(userId, 2)
      const first = await startPayment(userId, booking)
      const second = await startPayment(userId, booking)
      await markReturned(first)
      await makeOverdue(booking)
      await setReturnRelativeToDeadline(first, -1)
      await setReturnRelativeToDeadline(second, offset)
      expect(await bookingState(booking)).toMatchObject({ status: 'payment_confirming', slot_count: 2 })

      await markFailed(db, first)

      expect(await paymentState(first)).toMatchObject({ status: 'failed', query_count: 0, receipt_no: null })
      expect(await paymentState(second)).toEqual({
        status: 'pending', returned_in_time: false, query_count: 0, receipt_no: null,
      })
      expect(await bookingState(booking)).toEqual({
        status: 'pending', slot_count: 2, unpaid_counted: false, triggered_ban: false,
      })
      expect(await userState(userId)).toMatchObject({ unpaid_count: 0, unpaid_month: null, banned_until: null })
    })

    it('待付款預約已過期限才導回，先失效、釋放時段並按期限月份計次', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      await makeOverdue(booking)

      expect(await markReturned(payment)).toBe(String(booking.id))
      expect(await bookingState(booking)).toMatchObject({ status: 'expired', slot_count: 0, unpaid_counted: true })
      expect(await paymentState(payment)).toMatchObject({ status: 'pending', returned_in_time: false, query_count: 0 })
      expect(await userState(userId)).toMatchObject({ unpaid_count: 1, unpaid_month: await deadlineMonth(booking) })
    })

    // 015 L368–380：期限內導回可在開場後成立；移除導回比較會誤退，移除開場比較會擋下開場前的付款。
    it.each([
      { rule: '期限內導回且已開場', started: true },
      { rule: '期限後導回但還沒開場', started: false },
    ])('付款確認中，$rule 仍成立並保留時段', async ({ started }) => {
      const userId = await newUser()
      const booking = await book(userId, 2)
      const first = await startPayment(userId, booking)
      const payment = await startPayment(userId, booking)
      await markReturned(first)
      if (started) await moveToYesterday(booking)
      await makeOverdue(booking)
      await setReturnRelativeToDeadline(first, -1)
      await setReturnRelativeToDeadline(payment, started ? -1 : 1)
      expect(await bookingState(booking)).toMatchObject({ status: 'payment_confirming', slot_count: 2 })
      expect(await paymentState(payment)).toMatchObject({ status: 'pending', returned_in_time: started })

      const result = await markPaid(db, payment, booking)

      expect(result).toEqual({ result: 'paid', booking_id: booking.id, receipt_no: expect.stringMatching(/^R/) })
      expect(await bookingState(booking)).toEqual({
        status: 'paid', slot_count: 2, unpaid_counted: false, triggered_ban: false,
      })
      expect(await paymentState(payment)).toEqual({
        status: 'paid', returned_in_time: started, query_count: 0, receipt_no: result.receipt_no,
      })
      expect(await userState(userId)).toMatchObject({ unpaid_count: 0, unpaid_month: null, banned_until: null })
    })

    // 015 L368–375：漏掉開場後待退款分支，未在期限內導回的付款就會誤成立。
    it.each([
      { kind: '期限後才導回', returnedInTime: false },
      { kind: '沒有導回', returnedInTime: null },
    ])('付款確認中的場次已開場，$kind 的付款入帳後待退款並釋放全部時段', async ({ returnedInTime }) => {
      const userId = await newUser()
      const booking = await book(userId, 2)
      const first = await startPayment(userId, booking)
      const second = await startPayment(userId, booking)
      await markReturned(first)
      await moveToYesterday(booking)
      await makeOverdue(booking)
      await setReturnRelativeToDeadline(first, -1)
      if (returnedInTime === false) await markReturned(second)
      expect(await bookingState(booking)).toMatchObject({ status: 'payment_confirming', slot_count: 2 })
      expect(await paymentState(second)).toMatchObject({ returned_in_time: returnedInTime })

      expect(await markPaid(db, second, booking)).toMatchObject({ result: 'refund_pending', booking_id: booking.id })
      expect(await bookingState(booking)).toMatchObject({ status: 'refund_pending', slot_count: 0, unpaid_counted: false })
      expect(await paymentState(second)).toMatchObject({ status: 'paid', receipt_no: expect.stringMatching(/^R/) })
      expect(await userState(userId)).toMatchObject({ unpaid_count: 0 })
    })

    // 015 L341–355：把逾時移到金額檢查前，會釋放時段、計入第 3 次並造成禁約。
    it('已過期限的待付款收到金額不符通知，保留時段、次數和付款狀態', async () => {
      const userId = await newUser()
      const booking = await book(userId, 2)
      const payment = await startPayment(userId, booking)
      await makeOverdue(booking)
      const month = await deadlineMonth(booking)
      await setUnpaidCount(userId, 2, month)

      expect(await markPaid(db, payment, booking, null, booking.amount + 1)).toEqual({
        result: 'amount_mismatch', booking_id: booking.id,
      })
      expect(await bookingState(booking)).toEqual({
        status: 'pending', slot_count: 2, unpaid_counted: false, triggered_ban: false,
      })
      expect(await paymentState(payment)).toEqual({
        status: 'pending', returned_in_time: null, query_count: 0, receipt_no: null,
      })
      expect(await userState(userId)).toEqual({
        unpaid_count: 2, unpaid_month: month, banned_until: null, ban_reason: null,
      })
    })

    // 015 L345–355：B 已入帳就不再動預約；待付款案例刻意重現狀態不一致，才能抓到先逾時再查重複。
    // 021（F3）起 A 不再丟掉：照樣入帳、開收據，標成重複付款（之後顧客填帳戶退回），預約和會員一樣不動
    it.each([
      { rule: 'B 入帳使預約成立', status: 'paid' },
      { rule: 'B 入帳使預約待退款', status: 'refund_pending' },
      { rule: 'B 已入帳但預約仍是過期待付款', status: 'pending' },
    ])('$rule 時，A 入帳成重複付款，預約和會員不變', async ({ status }) => {
      const userId = await newUser()
      const booking = await book(userId, 2)
      const paymentA = await startPayment(userId, booking)
      const paymentB = await startPayment(userId, booking)
      if (status === 'refund_pending') {
        await moveToYesterday(booking)
        await makeOverdue(booking)
      }
      const resultB = await markPaid(db, paymentB, booking)
      expect(resultB).toMatchObject({
        result: status === 'refund_pending' ? 'refund_pending' : 'paid', receipt_no: expect.stringMatching(/^R/),
      })
      if (status === 'pending') {
        await db.query("update public.bookings set status = 'pending', paid_at = null where id = $1", [booking.id])
        await makeOverdue(booking)
      }
      const bookingBefore = await bookingState(booking)
      const userBefore = await userState(userId)
      expect(bookingBefore).toMatchObject({ status, slot_count: status === 'refund_pending' ? 0 : 2 })

      const resultA = await markPaid(db, paymentA, booking)
      expect(resultA).toEqual({ result: 'duplicate_paid', booking_id: booking.id, receipt_no: expect.stringMatching(/^R/) })
      expect(resultA.receipt_no).not.toBe(resultB.receipt_no)
      expect(await bookingState(booking)).toEqual(bookingBefore)
      expect(await paymentState(paymentA)).toEqual({
        status: 'paid', returned_in_time: null, query_count: 0, receipt_no: resultA.receipt_no,
      })
      expect(await value<string>(db, 'select extra_reason as value from public.payments where id = $1', [paymentA.id])).toBe('duplicate')
      expect(await paymentState(paymentB)).toMatchObject({ status: 'paid', query_count: 0, receipt_no: resultB.receipt_no })
      expect(await userState(userId)).toEqual(userBefore)
    })

    it.each([
      { rule: '期限內已付清時扣回次數並解禁', seconds: -10, undo: true },
      { rule: '期限後才付清時保留次數及禁約', seconds: 1, undo: false },
      { rule: '沒有付款時間時保留次數及禁約', seconds: null, undo: false },
    ])('時段被訂走而待退款，$rule', async ({ seconds, undo }) => {
      const userId = await newUser()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      const otherUserId = await newUser()
      await makeOverdue(booking)
      const month = await deadlineMonth(booking)
      await setUnpaidCount(userId, 2, month)
      await expire(booking)
      expect(await bookingState(booking)).toMatchObject({ status: 'expired', unpaid_counted: true, triggered_ban: true })
      const before = await userState(userId)
      expect(before).toMatchObject({ unpaid_count: 3, banned_until: expect.any(Date), ban_reason: 'unpaid' })

      const replacement = await value<Booking>(db, `
        select public.create_booking($1, venue_id, date, start_hour::int, hours::int) as value
          from public.bookings where id = $2
      `, [otherUserId, booking.id])
      const paidAt = await value<string | null>(db, `
        select (expires_at + ($2::int * interval '1 second'))::text as value from public.bookings where id = $1
      `, [booking.id, seconds])

      expect(await markPaid(db, payment, booking, paidAt)).toMatchObject({ result: 'refund_pending' })
      expect(await bookingState(booking)).toEqual({
        status: 'refund_pending', slot_count: 0, unpaid_counted: !undo, triggered_ban: !undo,
      })
      expect(await bookingState(replacement)).toMatchObject({ status: 'pending', slot_count: 1 })
      expect(await userState(userId)).toMatchObject({
        unpaid_count: undo ? 2 : 3, unpaid_month: month, banned_until: undo ? null : before.banned_until,
      })
    })

    // 015 L148–151：歸零後會員次數是 0，漏算同月逾時筆數會誤解禁。
    it('月初歸零後補付造成禁約的那筆，該月仍有 3 筆逾時就保留禁約', async () => {
      const userId = await newUser()
      const remaining: Booking[] = []
      for (let i = 0; i < 2; i++) {
        const booking = await book(userId)
        await makeOverdue(booking, true)
        await expire(booking)
        remaining.push(booking)
      }
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      // 第 4 筆先預約，等第 3 筆造成禁約後才到期並計次。
      const fourth = await book(userId)
      for (const overdue of [booking, fourth]) {
        await makeOverdue(overdue, true)
        await expire(overdue)
      }
      remaining.push(fourth)
      const month = await deadlineMonth(booking)
      expect(await bookingState(booking)).toEqual({
        status: 'expired', slot_count: 0, unpaid_counted: true, triggered_ban: true,
      })
      const before = await userState(userId)
      expect(before).toMatchObject({ unpaid_count: 4, unpaid_month: month, banned_until: expect.any(Date), ban_reason: 'unpaid' })
      await db.query('select public.reset_unpaid_counts()')
      const afterReset = { ...before, unpaid_count: 0 }
      expect(await userState(userId)).toEqual(afterReset)

      expect(await markPaid(db, payment, booking)).toMatchObject({ result: 'paid', receipt_no: expect.stringMatching(/^R/) })
      expect(await bookingState(booking)).toEqual({
        status: 'paid', slot_count: 1, unpaid_counted: false, triggered_ban: false,
      })
      for (const overdue of remaining) {
        expect(await bookingState(overdue)).toEqual({
          status: 'expired', slot_count: 0, unpaid_counted: true, triggered_ban: false,
        })
      }
      expect(await userState(userId)).toEqual(afterReset)
    })

    // 015 L152–156：漏掉更新禁約的檢查會誤解禁；只比較期限會漏同期限，只比較 id 會漏較晚期限。
    // 021（F7）起扣回時重新數「那個月還算著的逾時筆數」，前面兩次也要是真的逾時預約（以前直接把次數設成 2）
    it.each([
      { rule: '同期限且預約編號較大', sameDeadline: true },
      { rule: '期限較晚且預約編號較小', sameDeadline: false },
    ])('補付較早造成禁約的預約時，保留$rule的更新禁約', async ({ sameDeadline }) => {
      const userId = await newUser()
      for (let i = 0; i < 2; i++) {
        const earlier = await book(userId)
        await makeOverdue(earlier, true)
        await expire(earlier)
      }
      const first = await book(userId)
      const second = await book(userId)
      const [booking, newerBan] = sameDeadline ? [first, second] : [second, first]
      const payment = await startPayment(userId, booking)
      await makeOverdue(booking, true)
      await makeOverdue(newerBan, true)
      if (!sameDeadline) {
        await db.query(`
          update public.bookings
             set expires_at = expires_at + interval '1 microsecond',
                 created_at = created_at + interval '1 microsecond'
           where id = $1
        `, [newerBan.id])
      }
      const month = await deadlineMonth(booking)
      expect(await userState(userId)).toMatchObject({ unpaid_count: 2, unpaid_month: month })
      await expire(booking)
      // 模擬舊禁約已到期，讓下一筆逾時可以記下新的禁約。
      await db.query("update public.users set banned_until = now() - interval '1 second' where id = $1", [userId])
      await expire(newerBan)
      await db.query('select public.reset_unpaid_counts()')
      const before = await userState(userId)
      expect(before).toMatchObject({ unpaid_count: 0, unpaid_month: month, banned_until: expect.any(Date), ban_reason: 'unpaid' })
      expect(await bookingState(booking)).toMatchObject({ status: 'expired', unpaid_counted: true, triggered_ban: true })
      const newerBefore = await bookingState(newerBan)
      expect(newerBefore).toMatchObject({ status: 'expired', unpaid_counted: true, triggered_ban: true })

      expect(await markPaid(db, payment, booking)).toMatchObject({ result: 'paid', receipt_no: expect.stringMatching(/^R/) })
      expect(await bookingState(booking)).toEqual({
        status: 'paid', slot_count: 1, unpaid_counted: false, triggered_ban: false,
      })
      expect(await bookingState(newerBan)).toEqual(newerBefore)
      expect(await userState(userId)).toEqual(before)
    })

    // 015 L158–159：漏掉 ban_reason 條件會連取消過多的禁約一起解除。
    it('扣回未付款次數時保留取消過多造成的禁約', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      await makeOverdue(booking)
      const month = await deadlineMonth(booking)
      await setUnpaidCount(userId, 2, month)
      await expire(booking)
      expect(await bookingState(booking)).toMatchObject({ status: 'expired', unpaid_counted: true, triggered_ban: true })
      await db.query(`
        update public.users set banned_until = now() + interval '3 days', ban_reason = 'cancel_limit' where id = $1
      `, [userId])
      const before = await userState(userId)
      expect(before).toMatchObject({ unpaid_count: 3, unpaid_month: month, banned_until: expect.any(Date), ban_reason: 'cancel_limit' })

      expect(await markPaid(db, payment, booking)).toMatchObject({ result: 'paid', receipt_no: expect.stringMatching(/^R/) })
      expect(await bookingState(booking)).toEqual({
        status: 'paid', slot_count: 1, unpaid_counted: false, triggered_ban: false,
      })
      expect(await userState(userId)).toEqual({ ...before, unpaid_count: 2 })
    })

    // 015 L141–146：少了 unpaid_month = v_month，就會誤扣新月份的未付款次數。
    it('上月逾時的付款在本月入帳並成立，保留本月未付款次數', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      await makeOverdue(booking, true)
      const previousMonth = await deadlineMonth(booking)
      await expire(booking)
      expect(await bookingState(booking)).toMatchObject({ status: 'expired', slot_count: 0, unpaid_counted: true })
      expect(await userState(userId)).toMatchObject({ unpaid_count: 1, unpaid_month: previousMonth })
      const month = await currentMonth()
      await setUnpaidCount(userId, 2, month)

      expect(await markPaid(db, payment, booking)).toMatchObject({ result: 'paid', receipt_no: expect.stringMatching(/^R/) })
      expect(await bookingState(booking)).toEqual({
        status: 'paid', slot_count: 1, unpaid_counted: false, triggered_ban: false,
      })
      expect(await userState(userId)).toEqual({
        unpaid_count: 2, unpaid_month: month, banned_until: null, ban_reason: null,
      })
    })

    it('已有本月紀錄才處理上個月到期的預約，只釋放時段且不追溯計次', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const month = await currentMonth()
      await setUnpaidCount(userId, 2, month)
      await makeOverdue(booking, true)

      await expire(booking)

      expect(await bookingState(booking)).toEqual({
        status: 'expired', slot_count: 0, unpaid_counted: false, triggered_ban: false,
      })
      expect(await userState(userId)).toMatchObject({ unpaid_count: 2, unpaid_month: month, banned_until: null })
    })

    it('歸零只清已處理的舊月份次數，保留本月次數與現有禁約', async () => {
      const currentUser = await newUser()
      const previousUser = await newUser()
      const waitingUser = await newUser()
      const booking = await book(waitingUser)
      await makeOverdue(booking, true)
      const previousMonth = await deadlineMonth(booking)
      const month = await currentMonth()
      await setUnpaidCount(currentUser, 2, month)
      await setUnpaidCount(previousUser, 2, previousMonth)
      await setUnpaidCount(waitingUser, 2, previousMonth)

      await db.query('select public.reset_unpaid_counts()')

      expect(await userState(currentUser)).toMatchObject({ unpaid_count: 2, unpaid_month: month })
      expect(await userState(previousUser)).toMatchObject({ unpaid_count: 0 })
      expect(await userState(waitingUser)).toMatchObject({ unpaid_count: 2, unpaid_month: previousMonth })

      await expire(booking)
      const beforeReset = await userState(waitingUser)
      expect(beforeReset).toMatchObject({ unpaid_count: 3, unpaid_month: previousMonth, banned_until: expect.any(Date) })

      await db.query('select public.reset_unpaid_counts()')

      expect(await userState(waitingUser)).toMatchObject({
        unpaid_count: 0, banned_until: beforeReset.banned_until, ban_reason: 'unpaid',
      })
    })

    it('套用前檢查允許仍在期限內導回的付款，並擋下舊版留下的逾期導回', async () => {
      const migration = readFileSync(new URL(
        '../../supabase/migrations/20261130000015_payment_edge_cases.sql', import.meta.url,
      ), 'utf8')
      const guard = migration.match(/^do\s+\$\$[\s\S]*?^end\s+\$\$;/im)?.[0]
      if (!guard?.includes('LEGACY_CONFIRMING')) {
        throw new Error('找不到第 15 支 migration 的 LEGACY_CONFIRMING 檢查區塊')
      }

      const userId = await newUser()
      const booking = await book(userId)
      const payment = await startPayment(userId, booking)
      await markReturned(payment)
      await db.query(guard)

      // 模擬舊版導回把已逾期的預約留在付款確認中。
      await makeOverdue(booking)
      await expect(db.query(guard)).rejects.toMatchObject({
        code: 'P0001', message: expect.stringContaining('LEGACY_CONFIRMING'),
      })
    })
  })

  async function withBlockedPayment<A, B>(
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
          // B 提早失敗時讓輪詢結束，接著回報原始錯誤。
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
        if (!pending) throw new Error('尚未送出 B 的付款呼叫')
        await db.query('commit')
        committed = true
        return [resultA, await pending] as const
      } catch (error) {
        // 回滾釋放 A 持有的鎖，並保留最先發生的錯誤。
        if (!committed) await db.query('rollback').catch(() => {})
        throw error
      } finally {
        // 等 B 結束後才關閉連線，避免和 afterEach 的資料清理搶鎖。
        await pending?.catch(() => {})
      }
    } finally {
      await second.end()
    }
  }

  describe('兩個連線同時處理', () => {
    it('B 在取得鎖前失敗時回報原始 PostgreSQL 錯誤', async () => {
      await expect(withBlockedPayment(async (waitForB) => {
        await waitForB()
      }, client => client.query('select 1 / 0'))).rejects.toMatchObject({ code: '22012' })
    }, 20_000)

    it('A 失敗時先回滾，再等 B 完成已送出的查詢', async () => {
      const userId = await newUser()
      const error = new Error('模擬 A 取得鎖後失敗')
      let finishedB = false

      await expect(withBlockedPayment(async (waitForB) => {
        await db.query('select id from public.users where id = $1 for update', [userId])
        await waitForB()
        throw error
      }, async (client) => {
        await client.query('select id from public.users where id = $1 for update', [userId])
        await client.query('select 1')
        finishedB = true
      })).rejects.toBe(error)

      expect(finishedB).toBe(true)
    }, 20_000)

    it('同一預約的兩筆付款同時查到第 3 次，只有最後一筆回報失效', async () => {
      const userId = await newUser()
      const booking = await book(userId, 2)
      const first = await startPayment(userId, booking)
      const second = await startPayment(userId, booking)
      await markReturned(first)
      await markReturned(second)
      for (const payment of [first, second]) {
        await finish(db, payment, 0)
        await finish(db, payment, 1)
      }

      const results = await withBlockedPayment(async (waitForB) => {
        const result = await finish(db, first, 2)
        await waitForB()
        return result
      }, client => finish(client, second, 2))

      expect(results).toEqual([{ counted: true, expired: false }, { counted: true, expired: true }])
      expect(await paymentState(first)).toMatchObject({ query_count: 3 })
      expect(await paymentState(second)).toMatchObject({ query_count: 3 })
      expect(await bookingState(booking)).toMatchObject({ status: 'expired', slot_count: 0, unpaid_counted: false })
      expect(await userState(userId)).toMatchObject({ unpaid_count: 0 })
    }, 20_000)

    it('同一預約的兩筆付款同時失敗，最後退回待付款並保留時段', async () => {
      const userId = await newUser()
      const booking = await book(userId)
      const first = await startPayment(userId, booking)
      const second = await startPayment(userId, booking)
      await markReturned(first)
      await markReturned(second)

      await withBlockedPayment(async (waitForB) => {
        await markFailed(db, first)
        expect(await bookingState(booking)).toMatchObject({ status: 'payment_confirming' })
        await waitForB()
      }, client => markFailed(client, second))

      expect(await paymentState(first)).toMatchObject({ status: 'failed' })
      expect(await paymentState(second)).toMatchObject({ status: 'failed' })
      expect(await bookingState(booking)).toMatchObject({ status: 'pending', slot_count: 1 })
    }, 20_000)

    it('同一會員的兩筆付款同時入帳，一筆先逾時，兩筆都完成且收據編號不同', async () => {
      const userId = await newUser()
      const overdue = await book(userId)
      const regular = await book(userId)
      const overduePayment = await startPayment(userId, overdue)
      const regularPayment = await startPayment(userId, regular)
      await moveToYesterday(overdue)
      await makeOverdue(overdue)

      const [first, second] = await withBlockedPayment(async (waitForB) => {
        // A 先只鎖會員，B 必須等會員才可取收據編號。此時 A 再入帳，驗證鎖的順序。
        await db.query('select id from public.users where id = $1 for update', [userId])
        await waitForB()
        return markPaid(db, overduePayment, overdue)
      }, client => markPaid(client, regularPayment, regular))

      expect(first).toMatchObject({ result: 'refund_pending', booking_id: overdue.id, receipt_no: expect.stringMatching(/^R/) })
      expect(second).toMatchObject({ result: 'paid', booking_id: regular.id, receipt_no: expect.stringMatching(/^R/) })
      expect(first.receipt_no).not.toBe(second.receipt_no)
      expect(await paymentState(overduePayment)).toMatchObject({ status: 'paid', receipt_no: first.receipt_no })
      expect(await paymentState(regularPayment)).toMatchObject({ status: 'paid', receipt_no: second.receipt_no })
      expect(await bookingState(overdue)).toMatchObject({ status: 'refund_pending', slot_count: 0, unpaid_counted: true })
      expect(await bookingState(regular)).toMatchObject({ status: 'paid', slot_count: 1 })
      expect(await userState(userId)).toMatchObject({ unpaid_count: 1, unpaid_month: await deadlineMonth(overdue) })
    }, 20_000)
  })
})
