# 線上場地預約與付款管理平台

[![CI](https://github.com/boan-chen047/venue-booking-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/boan-chen047/venue-booking-platform/actions/workflows/ci.yml)

給運動場館用的線上預約平台。顧客用 LINE 登入，在首頁看哪些場地還空著、選時段預約、用綠界線上付款；取消後由系統自動轉帳退款。管理者在後台管理場地、預約、款項與會員。

這是 13 週的專題（2026/10/05–2027/01/03），目前在實作階段。

## 目前進度

| 功能 | 狀態 |
|---|---|
| 需求書、規格書、系統設計、19 頁設計稿 | 完成 |
| 首頁：場地卡片、篩選、公告、每 3 秒更新狀態 | 完成（讀資料庫） |
| 場地詳細頁、選時段＋確認預約頁 | 完成（讀資料庫；送出預約呼叫資料庫函式） |
| 資料庫：13 張資料表、權限、銀行代號、範例資料 | 完成，已套到 Supabase |
| LINE 登入、第一次登入（隱私權說明、姓名電話） | 完成 |
| 個人資料頁（看與修改姓名電話、停權與禁約提示）、使用規則頁 | 完成 |
| 加入官方帳號好友、刪除帳號 | 畫面做好了，按鈕還不能按（後端還沒做） |
| 綠界線上付款（測試環境）、付款收據、付款結果頁、預約明細頁 | 完成 |
| 我的預約列表（正在進行／已完成、篩選、分頁、繼續付款） | 完成 |
| 付款收據頁（可列印）、取消預約與退款帳戶、退款結果、退款收據 | 畫面做好了、讀資料庫；取消與退款還不能送出（後端還沒做） |
| 付款確認中的定時查詢 | 還沒做 |
| 管理後台 8 頁（預約總覽、場地設定、公告、付款記錄、退款記錄、報表、會員管理、操作紀錄） | 都看得到資料庫裡的資料；新增、修改、停權等動作還沒做 |
| 逾時釋放的排程、LINE 提醒、Google Drive 備份 | 還沒做 |
| BDD 情境（A1、B1、B2、B3、C1、P1） | 完成，125 個情境在手機、電腦各跑一次；還沒做的功能先寫好情境、標 `@待實作` |

網站該有的頁面都有了（11/14）：畫面先做好、顯示資料庫裡的資料；後端還沒做的動作，按鈕先不能按，旁邊標「尚未開放」。詳細的進度紀錄和已知問題在 [docs/README.md](docs/README.md)。

## 主要規則

- 開放時間 09:00–21:00，一次預約 1～3 個連續小時，最早可訂 30 天後。
- 開場前 15 分鐘截止預約，也是取消的期限。
- 送出預約就鎖住時段，保留 15 分鐘等付款；逾時自動釋放。
- 同一個時段不會被重複預約：靠資料庫的主鍵擋，不是程式先查再寫。
- 取消已付款的預約一律全額退款，退款成功才釋放時段。

完整規則和每條規則的理由在 [docs/02_需求與規格書.md](docs/02_需求與規格書.md)。

## 技術

| 用途 | 技術 |
|---|---|
| 前端與後端 | Nuxt 4（頁面在 `app/`，API 在 `server/api/`） |
| 樣式 | Tailwind CSS v4、shadcn-vue |
| 資料庫 | Supabase（PostgreSQL 17） |
| 登入與提醒 | LINE Login、LINE Messaging API |
| 付款 | 綠界金流（測試環境） |
| 備份 | Google Drive API |
| 部署 | Vercel |
| 測試 | Vitest（單元測試）、Playwright＋playwright-bdd（BDD 情境） |

## 開始開發

需要 Node 24 與 pnpm 10。

```bash
pnpm install
pnpm dev
```

開發伺服器在 `http://localhost:3000`。

第一次要先設環境變數：把 `.env.example` 複製成 `.env`，填入 Supabase 的後端專用金鑰（`sb_secret_` 開頭，在 Supabase 後台 Settings → API Keys）。`.env` 不會進 git。部署到 Vercel 時，同樣的變數要設在 Vercel 的環境變數裡。

| 變數 | 說明 |
|---|---|
| `SUPABASE_URL` | Supabase 專案網址 |
| `SUPABASE_SECRET_KEY` | 後端專用金鑰，可以繞過所有權限，只能放在後端 |
| `LINE_LOGIN_CHANNEL_ID`、`LINE_LOGIN_CHANNEL_SECRET` | LINE Login channel 的編號與密鑰 |
| `SESSION_SECRET` | 簽登入憑證用的亂數，至少 32 個字元；產生方式寫在 `.env.example` |
| `ECPAY_MERCHANT_ID`、`ECPAY_HASH_KEY`、`ECPAY_HASH_IV` | 綠界的特店編號與金鑰。`.env.example` 裡是綠界公開的測試特店，可以直接用 |
| `ECPAY_ENV` | `stage` 測試環境（不會真的扣款）、`production` 正式環境 |

**LINE 登入要登記 Callback URL：** 在 LINE Developers Console 的 channel → LINE Login 分頁，登記 `<網站網址>/api/auth/line/callback`。本機是 `http://localhost:3000/api/auth/line/callback`，正式環境是 Vercel 的網址。channel 是 Developing 狀態時只有自己能登入，要給別人用得切成 Published。

**綠界測試付款：** 測試卡號 `4311-9522-2222-2222`，安全碼任意三碼，有效期限填未來的月年，持卡人姓名和手機隨意填；3D 驗證頁按「取得 OTP」後輸入 `1234`。綠界的伺服器打不到 localhost，所以本機開發時，顧客付完款被導回的那一刻，後端會直接向綠界查詢結果來入帳；正式環境則是等綠界的通知。

**開發用的登入頁：** 開發模式（`pnpm dev`）可以開 `/dev/login`，選一個假的 LINE 使用者（老顧客、管理者、新顧客），不用真的操作 LINE。沒填 LINE 金鑰時，按「登入」會自動到這一頁。正式環境沒有這一頁。

其他指令：

| 指令 | 做什麼 |
|---|---|
| `pnpm test` | 單元測試（Vitest） |
| `pnpm lint` | 程式碼檢查（ESLint，規則在 `eslint.config.mjs`） |
| `pnpm typecheck` | 型別檢查（vue-tsc） |
| `pnpm test:bdd` | BDD 情境（Playwright，手機與電腦兩種寬度各跑一次，約 15 分鐘）。會在 Supabase 建 `test-` 開頭的測試帳號和兩個測試場地，跑完清掉；跑的時候正式網站首頁看得到測試場地。說明在 `tests/steps/README.md` |
| `pnpm build` | 正式版建置 |

第一次跑 BDD 前要先裝瀏覽器：`pnpm exec playwright install chromium`。

每次推送到 `master` 或開 PR，GitHub Actions 會自動跑 lint、型別檢查、單元測試和建置（`.github/workflows/ci.yml`）。

## 資料庫

資料表的 SQL 放在 `supabase/migrations/`，不在 Supabase 後台手動改表。

| 檔案 | 內容 |
|---|---|
| `20261112000001_tables.sql` | 13 張資料表、限制、索引 |
| `20261112000002_security.sql` | 開 RLS、收回公開角色的權限，只有後端能存取 |
| `20261112000003_triggers.sql` | 自動更新 `updated_at`、操作紀錄不可修改 |
| `20261112000004_banks.sql` | 10 家銀行的代號與帳號位數 |
| `20261112000005_booking_functions.sql` | 送出預約、釋放逾時預約的資料庫函式 |
| `20261113000006_payment_functions.sql` | 綠界付款：建立付款、付款確認中、付款失敗、入帳並產生收據 |
| `20261114000007_unpaid_count_rules.sql` | 未付款次數與晚到的付款的新規則：禁約時次數不歸零、扣回只扣同一個月、場次已開始的晚到付款改為待退款；每月歸零的函式 |
| `supabase/seed.sql` | 範例資料：6 個場地、2 個開發用帳號、3 則公告 |

套到 Supabase（需要 Supabase CLI，第一次要先連結專案，會問資料庫密碼）：

```bash
supabase link --project-ref dblimiqbzxnfmuzfyamd
supabase db push --include-seed
```

`--include-seed` 只有第一次會真的執行範例資料；之後改了 `seed.sql`，CLI 只會更新紀錄、不會重跑，要自己到 Supabase 後台的 SQL Editor 執行新增的那幾段。

**第一位管理者怎麼產生：** 先用 LINE 登入一次（這時是顧客），再到 Supabase 後台的 `users` 資料表，把自己那一列的 `role` 改成 `admin`。整個專案只需要做一次。

資料表設計和每個決定的理由在 [docs/04_系統設計.md](docs/04_系統設計.md) 第一章。

## 資料夾

| 資料夾 | 放什麼 |
|---|---|
| `app/` | 網頁畫面：`pages/` 頁面、`components/` 元件（`ui/` 是 shadcn-vue）、`assets/css/main.css` 配色 |
| `server/` | 後端 API：`api/` 路由、`utils/supabase.ts` 資料庫連線、`utils/venueStore.ts` 查詢、`utils/session.ts` 登入憑證、`utils/ecpay.ts` 綠界的檢查碼與表單、`utils/payments.ts` 入帳、`utils/currentUser.ts` 目前是誰在操作 |
| `shared/` | 前端和後端共用的邏輯：`utils/slot.ts` 時段規則、`utils/slotStatus.ts` 時段狀態判斷、`utils/phone.ts` 手機號碼檢查；`types/database.ts` 是從資料庫產生的型別 |
| `supabase/` | 資料庫的 migration 與範例資料 |
| `features/` | BDD 情境檔（繁體中文 Gherkin） |
| `tests/` | `unit/` 單元測試、`steps/` 情境的步驟定義 |
| `docs/` | 需求、規格、系統設計、設計稿 |

## 文件

| 文件 | 內容 |
|---|---|
| [01 需求書](docs/01_需求書.md) | 專案方向、主要功能、時程 |
| [02 需求與規格書](docs/02_需求與規格書.md) | 每個功能的規則與理由、流程圖 |
| [03 網頁導覽圖](docs/03_網頁導覽圖.md) | 頁面清單與架構 |
| [04 系統設計](docs/04_系統設計.md) | 資料庫、狀態圖、API、外部服務串接、前端 |
| [功能清單](docs/功能清單.md) | BDD 用的 18 個功能與規則 |
| [設計稿](docs/設計稿/index.html) | 各頁的視覺設計稿 |

## 開發方式

採用 BDD：一次挑一個功能，先把規則和例子寫成情境（`features/*.feature`），再照情境實作到全部通過。時間規則這類純邏輯另外寫單元測試。

## 版本選擇

- **TypeScript 用 5.9，不用 7**：TypeScript 7 改用 Go 重寫，沒有 Vue 編譯器需要的 JavaScript API；用 7 的話，Vue 讀不到 shadcn-vue 元件引用的型別，頁面直接 500。等 Vue 支援 7 再升級。
- **Tailwind v4 沒有 `tailwind.config.ts`**：設定都寫在 `app/assets/css/main.css` 的 `@theme`。
