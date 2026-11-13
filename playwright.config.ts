import { defineConfig, devices } from '@playwright/test'
import { defineBddConfig } from 'playwright-bdd'

// features/*.feature 是 BDD 情境（繁體中文，# language: zh-TW），
// tests/steps/ 是每一句情境對應的步驟定義。bddgen 會把兩者組成 Playwright 測試。
const testDir = defineBddConfig({
  features: 'features/*.feature',
  steps: 'tests/steps/**/*.ts',
  outputDir: '.features-gen',
  // 標 @待實作 的是功能還沒做的情境：先寫好規格，做到那個功能時拿掉標籤，跑到紅燈再實作。
  tags: 'not @待實作',
  // 其他情境每一句都要有步驟定義，少一句就在產生測試時報錯，不會默默跳過
  missingSteps: 'fail-on-gen',
})

export default defineConfig({
  testDir,
  // 情境跑在同一個 Supabase 專案、用同一組測試帳號和場地（tests/steps/support/db.ts），
  // 一次只能跑一個情境，不然會互相搶時段、互相清掉資料
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  // 首頁每 3 秒查一次、付款結果頁每 2 秒查一次，畫面上的變化最多要等幾秒
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:3100',
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    trace: 'retain-on-failure',
  },
  // 04 前端規定手機和電腦兩種寬度各跑一次
  projects: [
    { name: '手機', use: { ...devices['Pixel 7'] } },
    { name: '電腦', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } } },
  ],
  webServer: {
    command: 'pnpm exec nuxt dev --port 3100',
    url: 'http://localhost:3100',
    reuseExistingServer: true,
    timeout: 120_000,
  },
})
