import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// 資料庫測試：連一個真的 PostgreSQL（CI 每次臨時開一個，用完就丟，不是正式的 Supabase），
// 測資料庫函式本身，特別是兩個連線同時操作時的鎖（PGlite 只有一個連線測不到）。
// 連線網址從 DATABASE_URL 讀；CI 的設定見 .github/workflows/ci.yml 的 database 那段。
// 單元測試（tests/unit）不碰資料庫，用 vitest.config.ts。
export default defineConfig({
  test: {
    include: ['tests/db/**/*.test.ts'],
    environment: 'node',
    // 一個測試檔一個檔跑：大家共用同一個資料庫，同時跑會互相干擾
    fileParallelism: false,
    // 還沒有測試檔時不算失敗（11/30 先把環境架好，測試下一階段寫）
    passWithNoTests: true,
  },
  resolve: {
    alias: {
      '#shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },
})
