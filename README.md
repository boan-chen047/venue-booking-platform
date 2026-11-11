# 線上場地預約與付款管理平台

供場館管理者與顧客使用的線上場地預約平台：顧客用 LINE 登入，在首頁看場地卡片、預約時段、透過綠界線上付款；取消後由系統自動轉帳退款；管理者在後台管理場地、預約、款項與會員。

規劃文件在 [docs/](docs/README.md)，BDD 情境在 [features/](features/README.md)，視覺設計稿在 [docs/設計稿/](docs/設計稿/index.html)。

| 項目 | 內容 |
|---|---|
| 技術 | Nuxt 4、Tailwind CSS v4、shadcn-vue、Supabase（PostgreSQL）、LINE Login、LINE Messaging API、綠界金流（測試環境）、Google Drive API、Vercel |
| 開發方式 | BDD：先把功能規則寫成情境（`features/`），再照情境實作 |
| 時程 | 2026/10/05–2027/01/03（13 週） |

## 開始開發

需要 Node 24 與 pnpm 10。

```bash
pnpm install
pnpm dev            # 開發伺服器，http://localhost:3000
pnpm test           # 單元測試（Vitest）
pnpm lint           # 程式碼檢查（ESLint，規則在 eslint.config.mjs）
pnpm typecheck      # 型別檢查（vue-tsc）
pnpm test:bdd       # BDD 情境（Playwright，手機與電腦兩種寬度各跑一次）
pnpm build          # 正式打包
```

第一次跑 BDD 前要先裝瀏覽器：`pnpm exec playwright install chromium`。

推上 GitHub 後會自動跑一次 lint、型別檢查、單元測試和建置（`.github/workflows/ci.yml`）；推之前可以先在本機跑同樣四個指令。

## 資料夾

| 資料夾 | 放什麼 |
|---|---|
| `app/` | 網頁畫面：`pages/` 頁面、`components/ui/` shadcn-vue 元件、`assets/css/main.css` 配色（照設計稿的晨跑橘） |
| `server/` | 後端 API：`api/` 路由、`utils/fakeStore.ts` 假資料（還沒接 Supabase，回傳格式照 04 系統設計） |
| `shared/` | 前端和後端共用的邏輯，例如 `utils/phone.ts` 手機號碼檢查、`utils/slot.ts` 時段規則 |
| `features/` | BDD 情境檔（繁體中文 Gherkin） |
| `tests/steps/` | 情境的步驟定義；`tests/unit/` 單元測試 |
| `docs/` | 需求、規格、系統設計、設計稿 |

## 版本選擇

- **TypeScript 用 5.9，不用 7**：TypeScript 7 改用 Go 重寫，沒有 Vue 編譯器需要的 JavaScript API；用 7 的話，Vue 讀不到 shadcn-vue 元件引用的型別，頁面直接 500。等 Vue 支援 7 再升級。
- **Tailwind v4 沒有 `tailwind.config.ts`**：設定都寫在 `app/assets/css/main.css` 的 `@theme`。
