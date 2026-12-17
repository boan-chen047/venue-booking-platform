// 排程 API（/api/cron/）共用的檢查（04 第三章：排程用環境變數裡的密鑰驗證）。
//
// 排程由 Supabase 的 pg_cron 透過 pg_net 呼叫網址，請求帶 Authorization: Bearer <CRON_SECRET>。
// 密鑰存在 Vercel 的環境變數 CRON_SECRET 和 Supabase Vault（由需求方設定，程式裡不寫值）。
// 開發模式（pnpm dev）不檢查：BDD 要直接呼叫排程，本機的伺服器外面也連不到，跟 /api/auth/dev-login 一樣只在開發模式放寬。
import { timingSafeEqual } from 'node:crypto'
import type { H3Event } from 'h3'
import type { CronScope } from './scheduled'

export function requireCronSecret(event: H3Event): void {
  if (import.meta.dev) return
  const secret = process.env.CRON_SECRET
  if (!secret) {
    throw createError({ statusCode: 500, statusMessage: 'SERVER_MISCONFIGURED', message: '缺少環境變數 CRON_SECRET，請照 .env.example 設定' })
  }
  const given = Buffer.from(getHeader(event, 'authorization') ?? '')
  const expected = Buffer.from(`Bearer ${secret}`)
  // timingSafeEqual：比對時間跟內容無關，沒辦法用回應快慢猜出密鑰
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw createError({ statusCode: 401, statusMessage: 'UNAUTHENTICATED' })
  }
}

/**
 * 這次排程處理哪些資料：
 *   正式環境：全部，但跳過測試帳號（BDD 在正式資料庫跑，不能被正式排程搶先處理，11/28 決定）
 *   開發模式：BDD 可以在 body 帶 booking_ids，只處理這個情境建的預約
 */
export async function cronScope(event: H3Event): Promise<CronScope> {
  if (!import.meta.dev) return { skipTestAccounts: true }
  const body = ((await readBody(event).catch(() => null)) ?? {}) as { booking_ids?: unknown }
  return Array.isArray(body.booking_ids) ? { bookingIds: body.booking_ids.map(Number).filter(Number.isInteger) } : {}
}
