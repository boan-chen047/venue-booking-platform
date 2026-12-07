import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// 規則來源：02「未付款自動禁約」、migration 019。
// 「禁約到一個月後的同一天、同一時間」照台灣時間算。資料庫的時區跟 Supabase 一樣設成 UTC，
// 原本的 now() + interval '1 month' 在台灣 00:00～08:00 會差幾天；這裡防止以後改 expire_booking 時又改回去。
const connectionString = process.env.DATABASE_URL

describe.skipIf(!connectionString)('未付款禁約照台灣時間加一個月（第 19 支 migration）', () => {
  let db: Client
  let userId: string | undefined

  beforeAll(async () => {
    db = new Client({ connectionString, statement_timeout: 8_000, query_timeout: 10_000 })
    await db.connect()
    await db.query(`set time zone 'UTC'`)
  })

  afterAll(async () => {
    try {
      if (userId) {
        await db.query('delete from public.bookings where user_id = $1', [userId])
        await db.query('delete from public.users where id = $1', [userId])
      }
    }
    finally {
      await db.end()
    }
  }, 20_000)

  it('台灣時間加一個月：1 日凌晨不會少算、月底取最後一天', async () => {
    const { rows } = await db.query<{ v: string }>(`
      select to_char((t at time zone 'Asia/Taipei') + interval '1 month', 'YYYY-MM-DD HH24:MI') as v
        from unnest(array['2026-12-01 01:20+08', '2026-01-31 01:20+08', '2026-03-01 07:59+08']::timestamptz[]) with ordinality as x(t, n)
       order by n
    `)
    expect(rows.map(r => r.v)).toEqual(['2027-01-01 01:20', '2026-02-28 01:20', '2026-04-01 07:59'])
  })

  it('expire_booking 第 3 次逾時：禁約到期日是台灣時間的現在加一個月', async () => {
    await db.query('begin')
    try {
      const { rows: [u] } = await db.query<{ id: string }>(`
        insert into public.users (line_user_id, line_display_name, name, phone, privacy_agreed_at, unpaid_count, unpaid_month)
        values ($1, '資料庫測試', '資料庫測試', '0910000019', now(), 2, public.taipei_month(now() - interval '5 minutes'))
        returning id
      `, [`dbtest-${randomUUID()}`])
      userId = u!.id
      // 未付款次數照付款期限的台灣月份算：既有的 2 次要跟下面的付款期限（5 分鐘前）同一個月，
      // 不然在台灣每月 1 日 00:00～00:05 跑，會被當成不同月份、不會禁約
      const { rows: [b] } = await db.query<{ id: string }>(`
        select (public.create_booking($1, (select id from public.venues where is_active order by id limit 1),
                (now() at time zone 'Asia/Taipei')::date + 20, 20, 1))->>'id' as id
      `, [userId])
      await db.query(`update public.bookings set created_at = now() - interval '20 minutes', expires_at = now() - interval '5 minutes' where id = $1`, [b!.id])
      await db.query('select public.expire_booking($1)', [b!.id])
      // 021 起用拿到鎖之後的實際時間（clock_timestamp）算，會落在交易開始（now()）和現在之間
      const { rows: [r] } = await db.query<{ unpaid_count: number, ban_reason: string, same: boolean }>(`
        select unpaid_count, ban_reason,
               banned_until between (((now() at time zone 'Asia/Taipei') + interval '1 month') at time zone 'Asia/Taipei')
                                and (((clock_timestamp() at time zone 'Asia/Taipei') + interval '1 month') at time zone 'Asia/Taipei') as same
          from public.users where id = $1
      `, [userId])
      expect(r).toEqual({ unpaid_count: 3, ban_reason: 'unpaid', same: true })
      await db.query('commit')
    }
    catch (e) {
      await db.query('rollback')
      userId = undefined
      throw e
    }
  })

  it('現行的 expire_booking 照台灣時間加一個月，沒有改回「現在 + interval」', async () => {
    const { rows: [f] } = await db.query<{ src: string }>(`select prosrc as src from pg_proc where proname = 'expire_booking'`)
    // 021 起「現在」是 v_now（拿到鎖之後的實際時間）
    expect(f!.src).toContain(`(v_now at time zone 'Asia/Taipei') + interval '1 month'`)
    expect(f!.src).not.toMatch(/(now\(\)|v_now) \+ interval '1 month'/)
  })
})
