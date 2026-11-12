// 後端連 Supabase 的唯一入口（04 第一章：只有後端連資料庫）。
// 用後端專用金鑰（SUPABASE_SECRET_KEY，sb_secret_ 開頭），可以繞過 RLS，所以只能在 server/ 裡用，
// 不能放進 runtimeConfig.public，也不能在 app/ 裡 import。
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '#shared/types/database'

let client: SupabaseClient<Database> | undefined

export function useDb(): SupabaseClient<Database> {
  if (client) return client
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SECRET_KEY
  if (!url || !key) {
    // 訊息只說缺哪個變數，不印出值
    throw createError({ statusCode: 500, statusMessage: 'SERVER_MISCONFIGURED', message: '缺少環境變數 SUPABASE_URL 或 SUPABASE_SECRET_KEY，請照 .env.example 設定' })
  }
  client = createClient<Database>(url, key, {
    // 後端不需要登入狀態：不存 session、不自動換發憑證
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return client
}

/** 資料庫查詢失敗時統一丟 500；細節只記在伺服器紀錄，不回給前端（04 第三章：錯誤訊息不放資料庫錯誤） */
export function dbError(where: string, error: { message: string, code?: string }): never {
  console.error(`[db] ${where}:`, error.code, error.message)
  throw createError({ statusCode: 500, statusMessage: 'INTERNAL_ERROR' })
}
