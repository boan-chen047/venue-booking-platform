import { afterEach, describe, expect, it, vi } from 'vitest'
import { called, fakeDb, fakeDbError } from '../../../support/fakeDb'

// 首頁「我今天的場次」（server/api/stats/today.get.ts）：只算登入的人自己的，沒登入是 0（12/23 使用者決定）

async function run(meId: number | null) {
  const fake = fakeDb(() => ({ data: [], count: 2 }))
  const globals = {
    defineEventHandler: (fn: unknown) => fn, currentUserId: async () => meId, useDb: () => fake.db, dbError: fakeDbError,
    listActiveVenues: async () => [], occupiedByVenue: async () => new Map(), establishedHours: async () => [],
  }
  for (const [k, v] of Object.entries(globals)) vi.stubGlobal(k, v)
  vi.resetModules()
  vi.stubGlobal('countMyBookings', (await import('../../../../../server/utils/venueStore')).countMyBookings)
  const handler = (await import('../../../../../server/api/stats/today.get')).default as unknown as (e: unknown) => Promise<{ date: string, booked_count: number }>
  return { result: await handler({}), queries: fake.queries.filter(q => q.table === 'bookings') }
}

describe('首頁「我今天的場次」', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('沒登入：0，也不去查預約', async () => {
    const { result, queries } = await run(null)
    expect(result.booked_count).toBe(0)
    expect(queries).toHaveLength(0)
  })

  it('有登入：只算自己今天已付款、付款確認中的預約', async () => {
    const { result, queries } = await run(7)
    expect(result.booked_count).toBe(2)
    expect(queries).toHaveLength(1)
    expect(called(queries[0]!, 'eq', 'user_id', 7)).toBe(true)
    expect(called(queries[0]!, 'eq', 'date', result.date)).toBe(true)
    expect(called(queries[0]!, 'in', 'status', ['paid', 'payment_confirming'])).toBe(true)
  })
})
