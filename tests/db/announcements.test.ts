import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest'

// 規則來源：D5（顯示期間、結束日必填）、12/21 使用者決定改成手動排序、E3（操作紀錄）、migration 025；
// 12/22 顯示期間精確到分（migration 026：收時間的函式，收日期的改成換算後轉呼叫，操作紀錄記開始、結束的台灣時間）。
// 每個測試在一個交易裡做、做完 rollback，不留資料。交易裡的 now() 固定在交易開始的那一刻。
const connectionString = process.env.DATABASE_URL

describe.skipIf(!connectionString)('後台公告：發布、修改、刪除、調整順序（第 25、26 支 migration）', () => {
  let db: Client
  let adminId: string

  const q = <T extends Record<string, unknown>>(sql: string, params: unknown[] = []) => db.query<T>(sql, params).then(r => r.rows)
  const one = async <T extends Record<string, unknown>>(sql: string, params: unknown[] = []) => (await q<T>(sql, params))[0]!

  /** 預期資料庫函式丟出 code（和欄位 detail）；用 savepoint，交易可以繼續用 */
  async function expectFail(sql: string, params: unknown[], code: string, detail?: string) {
    await db.query('savepoint s')
    const err = await db.query(sql, params).then(() => null, (e: { message: string, detail?: string }) => e)
    await db.query('rollback to savepoint s')
    expect(err?.message).toBe(code)
    if (detail) expect(err?.detail).toBe(detail)
  }

  const create = (title: string, start: string, end: string | null, note = '') =>
    one<{ id: string }>(`select (public.admin_create_announcement($1, $2, $3, $4::date, $5::date))->>'id' as id`, [adminId, title, note, start, end]).then(r => r.id)

  /** 還沒結束的公告，照首頁的順序 */
  const order = async () => (await q<{ title: string }>(`select title from public.announcements where ends_at > now() order by sort_order, id`)).map(r => r.title)

  const lastLog = () => one<{ action: string, target_id: string, before: unknown, after: unknown }>(
    `select action, target_id::text, before, after from public.audit_logs where admin_id = $1 order by id desc limit 1`, [adminId])

  /** 台灣今天加幾天 */
  const day = (n: number) => one<{ d: string }>(`select ((now() at time zone 'Asia/Taipei')::date + $1::int)::text as d`, [n]).then(r => r.d)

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
    // 範例資料的公告先拿掉（交易結束會還原），順序只看這個測試建的
    await db.query('delete from public.announcements')
    adminId = (await one<{ id: string }>(`
      insert into public.users (line_user_id, line_display_name, name, phone, role, privacy_agreed_at)
      values ($1, '公告測試', '公告測試', '0910000025', 'admin', now()) returning id
    `, [`dbtest-${randomUUID()}`])).id
  })

  afterEach(async () => {
    await db.query('rollback')
  })

  describe('發布', () => {
    it('顯示期間照台灣日期：開始日 00:00 出現，結束日隔天 00:00 消失；可以同一天', async () => {
      const id = await create('球場整修', '2026-11-10', '2026-11-12')
      expect(await one(`select starts_at = '2026-11-10T00:00+08' as s, ends_at = '2026-11-13T00:00+08' as e from public.announcements where id = $1`, [id]))
        .toEqual({ s: true, e: true })
      const same = await create('當天', '2026-11-10', '2026-11-10')
      expect(await one(`select ends_at - starts_at = interval '1 day' as ok from public.announcements where id = $1`, [same])).toEqual({ ok: true })
    })

    it('內容、備註去掉前後空白；新發布的排在最前面', async () => {
      const [from, to] = [await day(0), await day(3)]
      await create('第一則', from, to)
      const id = await create('  第二則  ', from, to, '  只有後台看得到  ')
      expect(await one(`select title, content from public.announcements where id = $1`, [id])).toEqual({ title: '第二則', content: '只有後台看得到' })
      expect(await order()).toEqual(['第二則', '第一則'])
    })

    it('操作紀錄：發布公告，修改前是空的，修改後有內容和顯示期間', async () => {
      const id = await create('球場整修', '2026-11-06', '2026-11-08', '整修三天')
      expect(await lastLog()).toEqual({
        action: 'announcement.create', target_id: id, before: null,
        after: { title: '球場整修', note: '整修三天', starts_at: '2026-11-06 00:00', ends_at: '2026-11-09 00:00' },
      })
    })

    it('結束日沒填、早於開始日、內容空白或太長、備註太長：不存、不記', async () => {
      const sql = `select public.admin_create_announcement($1, $2, $3, $4::date, $5::date)`
      await expectFail(sql, [adminId, '球場整修', '', '2026-11-10', null], 'VALIDATION_FAILED', 'end_date')
      await expectFail(sql, [adminId, '球場整修', '', '2026-11-12', '2026-11-10'], 'VALIDATION_FAILED', 'end_date')
      await expectFail(sql, [adminId, '球場整修', '', null, '2026-11-10'], 'VALIDATION_FAILED', 'start_date')
      await expectFail(sql, [adminId, '   ', '', '2026-11-10', '2026-11-12'], 'VALIDATION_FAILED', 'title')
      await expectFail(sql, [adminId, '字'.repeat(101), '', '2026-11-10', '2026-11-12'], 'VALIDATION_FAILED', 'title')
      await expectFail(sql, [adminId, '球場整修', '字'.repeat(501), '2026-11-10', '2026-11-12'], 'VALIDATION_FAILED', 'note')
      expect(await one(`select count(*)::int as n from public.announcements`)).toEqual({ n: 0 })
      expect(await one(`select count(*)::int as n from public.audit_logs where admin_id = $1`, [adminId])).toEqual({ n: 0 })
    })

    it('不是管理者、已停權的管理者：FORBIDDEN', async () => {
      const sql = `select public.admin_create_announcement($1, '球場整修', '', '2026-11-10'::date, '2026-11-12'::date)`
      const { id: customer } = await one<{ id: string }>(`
        insert into public.users (line_user_id, line_display_name, name, phone, privacy_agreed_at)
        values ($1, '顧客', '顧客', '0910000026', now()) returning id`, [`dbtest-${randomUUID()}`])
      await expectFail(sql, [customer], 'FORBIDDEN')
      await db.query(`update public.users set suspended_at = now(), suspend_reason = '測試' where id = $1`, [adminId])
      await expectFail(sql, [adminId], 'FORBIDDEN')
    })
  })

  describe('修改', () => {
    const update = (id: string, title: string, start: string, end: string, note = '') =>
      one<{ changed: boolean }>(`select (public.admin_update_announcement($1, $2, $3, $4, $5::date, $6::date))->'changed' as changed`, [adminId, id, title, note, start, end]).then(r => r.changed)

    it('改內容：操作紀錄只放改了的欄位', async () => {
      const id = await create('球場整修', '2026-11-06', '2026-11-08')
      expect(await update(id, '球場整修，B 桌球室照常開放', '2026-11-06', '2026-11-08')).toBe(true)
      expect(await lastLog()).toEqual({
        action: 'announcement.update', target_id: id,
        before: { title: '球場整修' }, after: { title: '球場整修，B 桌球室照常開放' },
      })
    })

    it('只改結束日：紀錄也帶上內容，看得出是哪一則', async () => {
      const id = await create('球場整修', '2026-11-06', '2026-11-08')
      await update(id, '球場整修', '2026-11-06', '2026-11-10')
      expect(await lastLog()).toMatchObject({ before: { title: '球場整修', ends_at: '2026-11-09 00:00' }, after: { title: '球場整修', ends_at: '2026-11-11 00:00' } })
      expect(await one(`select ends_at = '2026-11-11T00:00+08' as ok from public.announcements where id = $1`, [id])).toEqual({ ok: true })
    })

    it('什麼都沒變：不寫、不記', async () => {
      const id = await create('球場整修', '2026-11-06', '2026-11-08')
      const before = await one(`select count(*)::int as n from public.audit_logs where admin_id = $1`, [adminId])
      expect(await update(id, ' 球場整修 ', '2026-11-06', '2026-11-08')).toBe(false)
      expect(await one(`select count(*)::int as n from public.audit_logs where admin_id = $1`, [adminId])).toEqual(before)
    })

    it('舊公告的結束時間不在 00:00：只改內容時不動顯示期間', async () => {
      const { id } = await one<{ id: string }>(`
        insert into public.announcements (title, content, starts_at, ends_at, created_by)
        values ('舊公告', '', '2026-11-26T04:37Z', '2026-12-12T04:37Z', $1) returning id`, [adminId])
      await update(id, '舊公告（改）', '2026-11-26', '2026-12-12')
      expect(await one(`select starts_at = '2026-11-26T04:37Z' as s, ends_at = '2026-12-12T04:37Z' as e from public.announcements where id = $1`, [id]))
        .toEqual({ s: true, e: true })
    })

    it('不存在的公告：NOT_FOUND；結束日早於開始日：VALIDATION_FAILED', async () => {
      const id = await create('球場整修', '2026-11-06', '2026-11-08')
      const sql = `select public.admin_update_announcement($1, $2, '球場整修', '', $3::date, $4::date)`
      await expectFail(sql, [adminId, 999999999, '2026-11-06', '2026-11-08'], 'NOT_FOUND')
      await expectFail(sql, [adminId, id, '2026-11-08', '2026-11-06'], 'VALIDATION_FAILED', 'end_date')
    })
  })

  describe('顯示期間到分（第 26 支）', () => {
    const createAt = (title: string, start: string, end: string | null) =>
      one<{ id: string }>(`select (public.admin_create_announcement($1, $2, '', $3::timestamptz, $4::timestamptz))->>'id' as id`, [adminId, title, start, end]).then(r => r.id)
    const updateAt = (id: string, title: string, start: string, end: string) =>
      one<{ changed: boolean }>(`select (public.admin_update_announcement($1, $2, $3, '', $4::timestamptz, $5::timestamptz))->'changed' as changed`, [adminId, id, title, start, end]).then(r => r.changed)
    const times = (id: string) => one<{ s: string, e: string }>(`
      select to_char(starts_at at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI:SS') as s,
             to_char(ends_at at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI:SS') as e
        from public.announcements where id = $1`, [id])

    it('發布：存到分（秒數捨去），操作紀錄記台灣時間', async () => {
      const id = await createAt('球場整修', '2026-11-06T09:15:42+08:00', '2026-11-08T18:30+08:00')
      expect(await times(id)).toEqual({ s: '2026-11-06 09:15:00', e: '2026-11-08 18:30:00' })
      expect(await lastLog()).toMatchObject({ after: { starts_at: '2026-11-06 09:15', ends_at: '2026-11-08 18:30' } })
    })

    it('結束沒填、不晚於開始（同一分鐘也不行）：VALIDATION_FAILED end_date', async () => {
      const sql = `select public.admin_create_announcement($1, '球場整修', '', $2::timestamptz, $3::timestamptz)`
      await expectFail(sql, [adminId, '2026-11-06T09:15+08:00', null], 'VALIDATION_FAILED', 'end_date')
      await expectFail(sql, [adminId, '2026-11-06T09:15+08:00', '2026-11-06T09:15:30+08:00'], 'VALIDATION_FAILED', 'end_date')
      await expectFail(sql, [adminId, '2026-11-06T09:15+08:00', '2026-11-06T09:00+08:00'], 'VALIDATION_FAILED', 'end_date')
      await expectFail(sql, [adminId, null, '2026-11-06T09:00+08:00'], 'VALIDATION_FAILED', 'start_date')
    })

    it('只改結束時間：紀錄只有結束和內容；什麼都沒變不記', async () => {
      const id = await createAt('球場整修', '2026-11-06T09:15+08:00', '2026-11-08T18:30+08:00')
      expect(await updateAt(id, '球場整修', '2026-11-06T09:15+08:00', '2026-11-08T20:00+08:00')).toBe(true)
      expect(await lastLog()).toEqual({
        action: 'announcement.update', target_id: id,
        before: { title: '球場整修', ends_at: '2026-11-08 18:30' }, after: { title: '球場整修', ends_at: '2026-11-08 20:00' },
      })
      expect(await updateAt(id, '球場整修', '2026-11-06T09:15+08:00', '2026-11-08T20:00+08:00')).toBe(false)
    })

    it('用日期修改（舊的函式）：日期沒變就保留到分的時間', async () => {
      const id = await createAt('球場整修', '2026-11-06T09:15+08:00', '2026-11-08T18:30+08:00')
      await db.query(`select public.admin_update_announcement($1, $2, '球場整修（改）', '', '2026-11-06'::date, '2026-11-08'::date)`, [adminId, id])
      expect(await times(id)).toEqual({ s: '2026-11-06 09:15:00', e: '2026-11-08 18:30:00' })
    })
  })

  describe('刪除', () => {
    it('刪掉、記下刪除前的內容', async () => {
      const id = await create('球場整修', '2026-11-06', '2026-11-08')
      await db.query(`select public.admin_delete_announcement($1, $2)`, [adminId, id])
      expect(await one(`select count(*)::int as n from public.announcements where id = $1`, [id])).toEqual({ n: 0 })
      expect(await lastLog()).toEqual({
        action: 'announcement.delete', target_id: id,
        before: { title: '球場整修', note: '', starts_at: '2026-11-06 00:00', ends_at: '2026-11-09 00:00' }, after: null,
      })
    })

    it('不存在：NOT_FOUND', async () => {
      await expectFail(`select public.admin_delete_announcement($1, 999999999)`, [adminId], 'NOT_FOUND')
    })
  })

  describe('調整順序', () => {
    const move = (id: string, offset: number) => db.query(`select public.admin_move_announcement($1, $2, $3)`, [adminId, id, offset])
    let ids: Record<string, string>

    beforeEach(async () => {
      const [from, to] = [await day(0), await day(5)]
      ids = {}
      // 發布順序 C、B、A → 首頁 A、B、C
      for (const t of ['C', 'B', 'A']) ids[t] = await create(t, from, to)
    })

    it('往前、往後：跟旁邊那一則對調，記下第幾則', async () => {
      await move(ids.B!, -1)
      expect(await order()).toEqual(['B', 'A', 'C'])
      expect(await lastLog()).toEqual({ action: 'announcement.move', target_id: ids.B, before: { title: 'B', order: 2 }, after: { title: 'B', order: 1 } })
      await move(ids.B!, 1)
      await move(ids.B!, 1)
      expect(await order()).toEqual(['A', 'C', 'B'])
    })

    it('第一則往前、最後一則往後、offset 不是 ±1：VALIDATION_FAILED', async () => {
      const sql = `select public.admin_move_announcement($1, $2, $3)`
      await expectFail(sql, [adminId, ids.A, -1], 'VALIDATION_FAILED', 'position')
      await expectFail(sql, [adminId, ids.C, 1], 'VALIDATION_FAILED', 'position')
      await expectFail(sql, [adminId, ids.B, 2], 'VALIDATION_FAILED', 'position')
      expect(await order()).toEqual(['A', 'B', 'C'])
    })

    it('已經結束的不參加排序：跳過它跟下一則還沒結束的對調；結束的本身不能移', async () => {
      // B 已經結束
      await db.query(`update public.announcements set starts_at = now() - interval '3 days', ends_at = now() - interval '1 second' where id = $1`, [ids.B])
      await move(ids.C!, -1)
      expect(await order()).toEqual(['C', 'A'])
      await expectFail(`select public.admin_move_announcement($1, $2, -1)`, [adminId, ids.B], 'INVALID_STATE')
    })

    it('還沒開始的也可以排：首頁到時候照這個順序', async () => {
      const later = await create('D', await day(10), await day(12))
      await move(later, 1)
      expect(await order()).toEqual(['A', 'D', 'B', 'C'])
    })

    it('sort_order 一樣的（不是從後台發的）：先重新編號再對調，不會沒效果', async () => {
      await db.query(`update public.announcements set sort_order = 0`)
      // 一樣時照編號排：C、B、A（C 最早建）
      expect(await order()).toEqual(['C', 'B', 'A'])
      await move(ids.A!, -1)
      expect(await order()).toEqual(['C', 'A', 'B'])
    })
  })
})
