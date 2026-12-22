import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// 單元測試：不用開瀏覽器、不用資料庫的純邏輯（格式檢查、金額計算、遮罩…）。
// 跟畫面、流程有關的放 features/（BDD，用 Playwright 跑）。
// 測試檔照正式程式的資料夾排，一個檔案一個測試檔：shared/utils/slot.ts → tests/unit/shared/utils/slot.test.ts。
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
