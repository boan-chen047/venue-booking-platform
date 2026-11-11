import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// 單元測試：不用開瀏覽器、不用資料庫的純邏輯（格式檢查、金額計算、遮罩…）。
// 跟畫面、流程有關的放 features/（BDD，用 Playwright 跑）。
export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
  resolve: {
    alias: {
      '#shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },
})
