import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

// 規則來源：A2 規則 1（預約、退款都處理完才能刪）、規則 4、5（滿 30 天清空前再檢查一次）、migration 024、028。
// 每個測試在一個交易裡做、做完 rollback，不留資料。
const connectionString = process.env.DATABASE_URL

type RefundStatus = 'processing' | 'confirming' | 'succeeded' | 'failed'

describe.skipIf(!connectionString)('刪除帳號前要先處理的項目（第 28 支 migration）', () => {
  let db: Client
  let userId: string
  let nextHour: number

  const id = async (sql: string, params: unknown[]) => (await db.query<{ id: string }>(sql, params)).rows[0]!.id

  /** 一筆預約，每筆用不同的時段。day 是跟台灣今天差幾天，-1 是昨天（場次已經結束） */
  const booking = (status: string, day = -1) => id(`
    insert into public.bookings (user_id, venue_id, date, start_hour, hours, price_per_hour, amount, status, expires_at, paid_at)
    values ($1, (select id from public.venues order by id limit 1), (now() at time zone 'Asia/Taipei')::date + $2::int, $3, 1, 300, 300, $4,
            now() - interval '1 day', now() - interval '1 day')
    returning id`, [userId, day, nextHour++, status])

  const payment = (bookingId: string, status: 'paid' | 'refunded', extra: 'duplicate' | 'amount_mismatch' | null = null) => id(`
    insert into public.payments (booking_id, merchant_trade_no, amount, received_amount, status, paid_at, extra_reason)
    values ($1, $2, 300, 300, $3, now() - interval '1 day', $4) returning id`,
  [bookingId, randomUUID().replaceAll('-', '').slice(0, 20), status, extra])

  const refund = (bookingId: string, paymentId: string, status: RefundStatus, failure: string | null = null, reason = 'customer_cancel') => id(`
    insert into public.refunds (booking_id, payment_id, amount, reason, bank_code, account_masked, status, failure_reason, succeeded_at)
    values ($1, $2, 300, $3, '004', '123＊＊＊＊89012', $4, $5, case when $4 = 'succeeded' then now() end) returning id`,
  [bookingId, paymentId, reason, status, failure])

  /** 要先處理的項目，只看預約編號和狀態 */
  const openItems = async () => {
    const { rows } = await db.query<{ items: { booking_id: number, state: string }[] }>('select public.account_open_items($1) as items', [userId])
    return rows[0]!.items.map(i => ({ id: String(i.booking_id), state: i.state }))
  }

  beforeAll(async () => {
    db = new Client({ connectionString, statement_timeout: 8_000, query_timeout: 10_000 })
    await db.connect()
    await db.query(`set time zone 'UTC'`)
  })

  afterAll(async () => {
    await db.end()
  })

  beforeEach(async () => {
    await db.query('begin')
    nextHour = 9
    userId = await id(`
      insert into public.users (line_user_id, line_display_name, name, phone, privacy_agreed_at)
      values ($1, '刪除測試', '刪除測試', '0910000028', now()) returning id`, [`dbtest-${randomUUID()}`])
  })

  afterEach(async () => {
    await db.query('rollback')
  })

  describe('退款', () => {
    it.each(['invalid_account', 'not_transferred'])('失敗過（%s）、後來成功：不用處理，可以申請刪除', async (failure) => {
      const b = await booking('cancelled')
      const p = await payment(b, 'refunded')
      await refund(b, p, 'failed', failure)
      await refund(b, p, 'succeeded')
      expect(await openItems()).toEqual([])
      const { rows } = await db.query('select public.request_account_deletion($1, null) as r', [userId])
      expect(rows[0].r).toMatchObject({ ok: true })
    })

    it.each<[RefundStatus, string | null]>([['processing', null], ['confirming', null], ['failed', 'invalid_account']])('失敗後重新送出，最新一筆是 %s：要先處理', async (status, failure) => {
      const b = await booking('cancelling')
      const p = await payment(b, 'paid')
      await refund(b, p, 'failed', 'not_transferred')
      await refund(b, p, status, failure)
      expect(await openItems()).toEqual([{ id: b, state: `refund_${status}` }])
    })

    it('一次就成功：不用處理；取消中但還沒有退款記錄：退款處理中', async () => {
      const done = await booking('cancelled')
      await refund(done, await payment(done, 'refunded'), 'succeeded')
      const b = await booking('cancelling')
      await payment(b, 'paid')
      expect(await openItems()).toEqual([{ id: b, state: 'refund_processing' }])
    })
  })

  describe('收了要退的款項（重複付款、金額不符經核實）', () => {
    it.each(['duplicate', 'amount_mismatch'] as const)('%s 還沒填退款帳戶：待退款，不能申請刪除', async (extra) => {
      const b = await booking('paid')
      if (extra === 'duplicate') await payment(b, 'paid')
      await payment(b, 'paid', extra)
      expect(await openItems()).toEqual([{ id: b, state: 'refund_pending' }])
      const { rows } = await db.query('select public.request_account_deletion($1, null) as r', [userId])
      expect(rows[0].r).toMatchObject({ ok: false, code: 'HAS_ACTIVE_ITEMS' })
    })

    it('退款失敗：顯示退款失敗；重新送出後成功：不用處理', async () => {
      const b = await booking('paid')
      await payment(b, 'paid')
      const p = await payment(b, 'paid', 'duplicate')
      await refund(b, p, 'failed', 'invalid_account', 'extra_payment')
      expect(await openItems()).toEqual([{ id: b, state: 'refund_failed' }])
      await refund(b, p, 'succeeded', null, 'extra_payment')
      await db.query(`update public.payments set status = 'refunded' where id = $1`, [p])
      expect(await openItems()).toEqual([])
    })

    it('同一筆預約取消的退款成功了，重複付款還沒退：還是待退款', async () => {
      const b = await booking('cancelled')
      const first = await payment(b, 'refunded')
      await payment(b, 'paid', 'duplicate')
      await refund(b, first, 'failed', 'invalid_account')
      await refund(b, first, 'succeeded')
      expect(await openItems()).toEqual([{ id: b, state: 'refund_pending' }])
    })
  })

  it('一般已付款：場次結束的不用處理，還沒結束的要', async () => {
    await payment(await booking('paid'), 'paid')
    const future = await booking('paid', 5)
    await payment(future, 'paid')
    expect(await openItems()).toEqual([{ id: future, state: 'paid' }])
  })

  describe('申請滿 30 天的清空', () => {
    const purge = async () => {
      await db.query(`update public.users set deletion_requested_at = now() - interval '31 days' where id = $1`, [userId])
      const { rows } = await db.query<{ n: number }>('select public.purge_deleted_accounts($1) as n', [userId])
      return rows[0]!.n
    }

    it('退款失敗過、後來成功：清空個資', async () => {
      const b = await booking('cancelled')
      const p = await payment(b, 'refunded')
      await refund(b, p, 'failed', 'not_transferred')
      await refund(b, p, 'succeeded')
      expect(await purge()).toBe(1)
      const { rows } = await db.query('select name, phone, line_user_id from public.users where id = $1', [userId])
      expect(rows[0]).toEqual({ name: null, phone: null, line_user_id: null })
    })

    it('重複付款還沒退：先不清空', async () => {
      const b = await booking('paid')
      await payment(b, 'paid')
      await payment(b, 'paid', 'duplicate')
      expect(await purge()).toBe(0)
    })
  })

  it('訪客和一般登入者不能執行（權限沒有因為重新定義而放寬）', async () => {
    const { rows } = await db.query(`
      select has_function_privilege('anon', 'public.account_open_items(bigint)', 'execute') as anon,
             has_function_privilege('authenticated', 'public.account_open_items(bigint)', 'execute') as authenticated,
             has_function_privilege('service_role', 'public.account_open_items(bigint)', 'execute') as service_role`)
    expect(rows[0]).toEqual({ anon: false, authenticated: false, service_role: true })
  })
})
