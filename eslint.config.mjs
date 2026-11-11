// 程式碼檢查設定（pnpm lint）。基本規則來自 @nuxt/eslint，它知道 Nuxt 的自動匯入和資料夾慣例。
// withNuxt 讀的 .nuxt/eslint.config.mjs 是 `nuxt prepare` 產生的（pnpm install 後會自動跑）。
import withNuxt from './.nuxt/eslint.config.mjs'

export default withNuxt(
  {
    // 不檢查的地方：shadcn-vue 產生的元件（照它原本的寫法，不改）、文件與設計稿、測試產出
    ignores: ['app/components/ui/**', 'docs/**', '.features-gen/**', 'playwright-report/**', 'test-results/**'],
  },
  {
    rules: {
      // 用 TypeScript 的 ?: 宣告選填屬性就夠了，沒給就是 undefined，不用每個都另外寫預設值
      'vue/require-default-prop': 'off',
    },
  },
)
