import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dailyCsv, previousMonth, runScheduledBackup } from '../../../../server/utils/backup'
import { fetchAll } from '../../../../server/utils/fetchAll'
import { called, fakeDb, fakeDbError } from '../../support/fakeDb'

// 資料備份（server/utils/backup.ts）：上個月怎麼算、每天要做哪幾份、漏跑時補做哪幾份。
// 備份檔的內容、上傳、刪舊檔由 BDD E4 檢查。

const save = vi.hoisted(() => vi.fn(async (_file: { kind: string, period: string }) => 'file-1'))
const purgeBefore = vi.hoisted(() => vi.fn(async (_cutoff: string) => 0))
vi.mock('../../../../server/utils/drive', () => ({ DriveError: class extends Error {}, useDrive: () => ({ save, purgeBefore }) }))

describe('previousMonth 上個月（每月 1 日的月報表）', () => {
  it.each([
    ['2026-12-01', '2026-11'],
    ['2026-01-01', '2025-12'],
    ['2026-10-15', '2026-09'],
    ['2026-03-01', '2026-02'],
  ])('%s → %s', (date, expected) => {
    expect(previousMonth(date)).toBe(expected)
  })
})

describe('runScheduledBackup', () => {
  /** done：已經備份成功的，例如「daily 2026-12-31」 */
  function setup(at: string, done: string[] = [], lookupError: unknown = null) {
    vi.setSystemTime(new Date(at))
    const fake = fakeDb((q) => {
      if (q.table !== 'drive_exports') return { data: [] }
      if (q.op === 'upsert') return {}
      const hit = done.some((d) => {
        const [kind, period] = d.split(' ')
        return called(q, 'eq', 'period_type', kind) && called(q, 'eq', 'period', period)
      })
      return { data: hit ? { id: 1 } : null, error: lookupError }
    })
    vi.stubGlobal('useDb', () => fake.db)
    return fake
  }
  const saved = () => save.mock.calls.map(([f]) => `${f.kind} ${f.period}`)

  beforeEach(() => {
    vi.useFakeTimers()
    save.mockClear()
    purgeBefore.mockClear()
    vi.stubGlobal('dbError', fakeDbError)
    vi.stubGlobal('fetchAll', fetchAll)
    vi.stubGlobal('dayRange', () => ({ from: '2026-12-31T00:00:00+08:00', to: '2027-01-01T00:00:00+08:00' }))
    vi.stubGlobal('buildReport', async () => ({ received: 0, refunded: 0, refunding: 0, net: 0, venues: [] }))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('平常 00:00：只備份前一天；已經備份過也照做，覆蓋同一份', async () => {
    setup('2026-12-22T16:00:00Z', ['daily 2026-12-22']) // 台灣 12/23 00:00
    await runScheduledBackup()
    expect(saved()).toEqual(['daily 2026-12-22'])
    expect(purgeBefore).not.toHaveBeenCalled()
  })

  it('每月 1 日：另外產生上個月的月報表、刪掉超過 5 年的', async () => {
    setup('2026-12-31T16:00:00Z')
    await runScheduledBackup()
    expect(saved()).toEqual(['daily 2026-12-31', 'monthly 2026-12'])
    expect(purgeBefore).toHaveBeenCalledWith('2022-01-01')
  })

  it('補做：都成功了就什麼都不做', async () => {
    setup('2026-12-31T16:10:00Z', ['daily 2026-12-31', 'monthly 2026-12'])
    expect(await runScheduledBackup({ catchUp: true })).toEqual({ results: [], purged: null })
    expect(saved()).toEqual([])
  })

  it('補做：00:00 整個沒跑，兩份都補', async () => {
    setup('2026-12-31T16:10:00Z')
    await runScheduledBackup({ catchUp: true })
    expect(saved()).toEqual(['daily 2026-12-31', 'monthly 2026-12'])
  })

  it('補做：只有一份沒成功，就只補那一份', async () => {
    const fake = setup('2026-12-31T22:30:00Z', ['daily 2026-12-31']) // 台灣 06:30，還是同一天
    await runScheduledBackup({ catchUp: true })
    expect(saved()).toEqual(['monthly 2026-12'])
    // 只有「成功」的紀錄才算做過，失敗的要再做
    expect(called(fake.queries[0]!, 'eq', 'status', 'success')).toBe(true)
  })

  it('補做前查不到紀錄：丟錯，不亂蓋檔案', async () => {
    setup('2026-12-31T16:10:00Z', [], { message: 'boom' })
    await expect(runScheduledBackup({ catchUp: true })).rejects.toThrow()
    expect(saved()).toEqual([])
  })
})

describe('dailyCsv 每日備份的內容', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('一天有變動的超過 1000 筆：全部都備份到（Supabase 一次最多回 1000 筆）', async () => {
    const all = Array.from({ length: 1001 }, (_, i) => ({
      id: i + 1, user_id: 7, date: '2026-12-25', start_hour: 18, hours: 1, amount: 300, status: 'paid',
      created_at: '2026-12-22T02:00:00Z', updated_at: '2026-12-22T02:00:00Z', venue: { name: 'A 羽球場' },
    }))
    const fake = fakeDb((q) => {
      if (q.table !== 'bookings') return { data: [] }
      const [from, to] = (q.calls.find(c => c.method === 'range')?.args ?? [0, 999]) as [number, number]
      return { data: all.slice(from, to + 1) }
    })
    vi.stubGlobal('useDb', () => fake.db)
    vi.stubGlobal('dbError', fakeDbError)
    vi.stubGlobal('fetchAll', fetchAll)
    vi.stubGlobal('dayRange', () => ({ from: '2026-12-22T00:00:00+08:00', to: '2026-12-23T00:00:00+08:00' }))
    const { csv, rows } = await dailyCsv('2026-12-22')
    expect(rows).toBe(1001)
    expect(csv).toContain('預約,1001,1001,')
  })
})
