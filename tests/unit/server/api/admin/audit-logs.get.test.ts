import { afterEach, describe, expect, it, vi } from 'vitest'
import { called, fakeDb, fakeDbError } from '../../../support/fakeDb'

// 後台操作紀錄（server/api/admin/audit-logs.get.ts）：測試帳號做的預設不列，選了操作人就照選的列（12/23）。
// 測試環境沒有 import.meta.dev，跑的是正式環境的規則。

async function run(query: Record<string, string>) {
  const fake = fakeDb((q) => {
    if (q.table === 'users') return { data: [{ id: 1, name: '館長', role: 'admin' }, { id: 9, name: 'TEST', role: 'admin' }] }
    return { data: [] }
  })
  const globals = {
    defineEventHandler: (fn: unknown) => fn, requireAdmin: async () => ({ id: 1 }), getQuery: () => query,
    useDb: () => fake.db, dbError: fakeDbError, customerLabel: () => '',
  }
  for (const [k, v] of Object.entries(globals)) vi.stubGlobal(k, v)
  vi.resetModules()
  const handler = (await import('../../../../../server/api/admin/audit-logs.get')).default as unknown as (e: unknown) => Promise<{ admins: { id: number, name: string }[] }>
  const result = await handler({})
  return { result, list: fake.queries.find(q => q.table === 'audit_logs')! }
}

describe('操作紀錄排除測試帳號', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('沒選操作人：只列真的管理者做的；測試帳號還在操作人選單裡', async () => {
    const { result, list } = await run({ y: '2026', m: '12' })
    expect(called(list, 'eq', 'operator.is_test', false)).toBe(true)
    expect(result.admins.map(a => a.name)).toEqual(['館長', 'TEST'])
  })

  it('選了操作人：照選的列，測試帳號也看得到', async () => {
    const { list } = await run({ y: '2026', m: '12', admin_id: '9' })
    expect(called(list, 'eq', 'admin_id', 9)).toBe(true)
    expect(list.calls.some(c => c.args[0] === 'operator.is_test')).toBe(false)
  })

  it('操作人的編號不對（不是數字）：當成沒選，一樣不列測試帳號', async () => {
    const { list } = await run({ y: '2026', m: '12', admin_id: 'abc' })
    expect(called(list, 'eq', 'operator.is_test', false)).toBe(true)
  })
})
