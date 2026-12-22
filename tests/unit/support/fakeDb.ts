// 單元測試用的假資料庫（Supabase 用戶端的形狀）：
//   db.from(表).select(...).eq(...)...  每個方法都記下來、回傳自己，await 時交給 resolve 決定回什麼
//   db.rpc(函式, 參數)                   交給 rpc 決定回什麼
// 測試可以從 queries、rpcCalls 檢查程式送了哪些查詢、呼叫了哪些資料庫函式。
import { vi } from 'vitest'

export interface Call { method: string, args: unknown[] }
export type Op = 'select' | 'update' | 'insert' | 'upsert' | 'delete'

export interface FakeQuery {
  table: string
  /** 第一個 select／update／insert／upsert／delete 決定這是哪一種查詢（update(...).select('id') 還是 update） */
  op: Op | undefined
  /** update、insert、upsert 帶的資料；select 帶的欄位 */
  payload: unknown
  calls: Call[]
}

export interface DbResult { data?: unknown, error?: unknown, count?: number | null }

const OPS = new Set<string>(['select', 'update', 'insert', 'upsert', 'delete'])

/** 這個查詢有沒有呼叫過 method，而且參數開頭跟 args 一樣 */
export function called(q: FakeQuery, method: string, ...args: unknown[]): boolean {
  return q.calls.some(c => c.method === method && args.every((a, i) => JSON.stringify(c.args[i]) === JSON.stringify(a)))
}

export function fakeDb(
  resolve: (q: FakeQuery) => DbResult = () => ({ data: null, error: null }),
  rpc: (fn: string, args: Record<string, unknown>) => DbResult | Promise<DbResult> = () => ({ data: null, error: null }),
) {
  const queries: FakeQuery[] = []
  const rpcCalls: Array<{ fn: string, args: Record<string, unknown> }> = []

  function builder(q: FakeQuery): unknown {
    return new Proxy({}, {
      get(_target, prop) {
        if (prop === 'then') {
          return (onFulfilled: (v: unknown) => unknown, onRejected: (e: unknown) => unknown) =>
            Promise.resolve().then(() => ({ data: null, error: null, ...resolve(q) })).then(onFulfilled, onRejected)
        }
        return (...args: unknown[]) => {
          const method = String(prop)
          if (OPS.has(method) && q.op === undefined) {
            q.op = method as Op
            q.payload = args[0]
          }
          q.calls.push({ method, args })
          return builder(q)
        }
      },
    })
  }

  const db = {
    from: vi.fn((table: string) => {
      const q: FakeQuery = { table, op: undefined, payload: undefined, calls: [] }
      queries.push(q)
      return builder(q)
    }),
    rpc: vi.fn(async (fn: string, args: Record<string, unknown> = {}) => {
      rpcCalls.push({ fn, args })
      return { data: null, error: null, ...(await rpc(fn, args)) }
    }),
  }
  return { db, queries, rpcCalls }
}

/** createError 的替身：丟出帶 statusCode、data 的錯誤 */
export const fakeCreateError = (options: object) => Object.assign(new Error('HTTP_ERROR'), options)

/** dbError 的替身：丟出記得在哪裡出錯的錯誤 */
export const fakeDbError = (where: string, error: unknown): never => {
  throw Object.assign(new Error(`DB_ERROR ${where}`), { where, error })
}
