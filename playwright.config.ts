import { defineConfig, devices } from '@playwright/test'
import { defineBddConfig } from 'playwright-bdd'

// features/*.feature 是 BDD 情境（繁體中文，# language: zh-TW），
// tests/steps/ 是每一句情境對應的步驟定義。bddgen 會把兩者組成 Playwright 測試。
const testDir = defineBddConfig({
  features: 'features/*.feature',
  steps: 'tests/steps/**/*.ts',
  outputDir: '.features-gen',
  // 還沒寫步驟定義的情境先跳過，不讓整批產生失敗；寫好步驟後就會真的執行（紅燈→綠燈）
  missingSteps: 'skip-scenario',
})

export default defineConfig({
  testDir,
  fullyParallel: true,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:3100',
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    trace: 'on-first-retry',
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
