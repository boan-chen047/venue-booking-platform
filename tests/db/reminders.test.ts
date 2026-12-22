import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// 規則來源：E2（前一天 LINE 提醒）、11/26 決定共推 4 次、migration 027。
// 在一個交易裡做、做完 rollback，不留資料。
const connectionString = process.env.DATABASE_URL

describe.skipIf(!connectionString)('LINE 提醒紀錄（第 27 支 migration）', () => {
  let db: Client
  let insert: (attempts: number) => Promise<string | null>

  beforeAll(async () => {
    db = new Client({ connectionString })
    await db.connect()
    await db.query('begin')
    const user = (await db.query(`insert into public.users (line_user_id, line_display_name, name, phone) values ('test-reminder', 'R', 'R', '0911000099') returning id`)).rows[0].id
    const venue = (await db.query('select id from public.venues order by id limit 1')).rows[0].id
    const booking = (await db.query(
      `insert into public.bookings (user_id, venue_id, date, start_hour, hours, price_per_hour, amount, status, expires_at, paid_at)
       values ($1, $2, current_date + 20, 10, 1, 300, 300, 'paid', now(), now()) returning id`, [user, venue])).rows[0].id
    insert = async (attempts) => {
      await db.query('savepoint s')
      return db.query(
        `insert into public.line_reminders (booking_id, user_id, message_id, kind, status, attempts) values ($1, $2, $3, 'daily', 'failed', $4)`,
        [booking, user, randomUUID(), attempts],
      ).then(() => null, async (e: { constraint?: string, code?: string }) => {
        await db.query('rollback to savepoint s')
        return e.constraint ?? e.code ?? 'error'
      })
    }
  })
  afterAll(async () => {
    await db.query('rollback')
    await db.end()
  })

  it('第 5 次寫不進去，第 4 次可以', async () => {
    expect(await insert(5)).toBe('chk_reminders_attempts')
    expect(await insert(4)).toBeNull()
  })

  it('同一筆預約只能有一列', async () => {
    expect(await insert(1)).toMatch(/booking_id/)
  })
})
