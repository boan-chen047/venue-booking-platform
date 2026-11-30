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

  function finish(client: Client, payment: Payment, queryCount: number) {
    return value<FinishResult>(
      client, 'select public.finish_confirming_query($1, $2) as value', [payment.id, queryCount],
    )
  }

  function markPaid(client: Client, payment: Payment, booking: Booking, paidAt: string | null = null) {
    return value<PaidResult>(client, `
      select public.mark_paid($1, $2, $3, 'Credit_CreditCard', $4) as value
    `, [payment.tradeNo, booking.amount, `E${payment.id}`, paidAt])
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
      if (connected) await db.query('rollback')
      userIds = []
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
      let committed = false
      try {
        let pending: Promise<B> | undefined
        const resultA = await runA(async () => {
          pending = runB(second)
          // 即使 B 提早失敗，也等 A 提交或回滾時再處理，避免未處理的拒絕。
          void pending.catch(() => {})
          await expect.poll(
            () => value<boolean>(db, 'select pg_backend_pid() = any(pg_blocking_pids($1)) as value', [pid]),
            { interval: 25, timeout: 3_000, message: '確認 B 已被 A 的交易鎖住' },
          ).toBe(true)
        })
        if (!pending) throw new Error('尚未送出 B 的付款呼叫')
        await db.query('commit')
        committed = true
        return [resultA, await pending] as const
      } finally {
        if (!committed) await db.query('rollback')
      }
    } finally {
      await second.end()
    }
  }

  describe('兩個連線同時處理', () => {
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
