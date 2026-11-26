# 線上場地預約與付款管理平台

[![CI](https://github.com/boan-chen047/venue-booking-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/boan-chen047/venue-booking-platform/actions/workflows/ci.yml)

給運動場館用的線上預約平台。顧客用 LINE 登入，在首頁看哪些場地還空著、選時段預約、用綠界線上付款；取消後由系統自動轉帳退款。管理者在後台管理場地、預約、款項與會員。

- **網站：** [venue-booking-platform-w1wg.vercel.app](https://venue-booking-platform-w1wg.vercel.app)（綠界是測試環境，不會真的扣款）
- **時程：** 13 週專題（2026/10/05–2027/01/03），目前在實作階段

## 做到哪

| | 功能 |
|---|---|
| ✅ 已上線 | 首頁場地卡片、選時段預約、LINE 登入、綠界付款與付款收據、我的預約、個人資料；管理後台 8 頁（目前只能查詢） |
| 🟡 做好、還沒上線 | 取消預約與退款；一天取消待付款第 5 次禁約 3 天；「取消並重新預約」；付款確認中的卡片顯示已預約；綠界通知防灌爆、安全標頭；退款的銀行欄位只用鍵盤也能選（都在分支 `feature/refund-and-bdd-alignment`。11/27 改成退款帳號不加密、不用設金鑰；第 8 支 migration 11/27 已套到正式資料庫，等 C2～C4 的 BDD 跑過再合併上線） |
| ⬜ 還沒做 | 逾時釋放的排程、後台的新增與修改、LINE 提醒、資料備份、刪除帳號 |

每個功能做到哪一步、已知問題和下一步，看[目前進度](docs/目前進度.md)。

## 快速開始

需要 Node 24 與 pnpm 10。

```bash
pnpm install
cp .env.example .env   # 填入 Supabase 金鑰
pnpm dev               # http://localhost:3000
```

環境變數、LINE 登入、綠界測試卡、測試指令都在[開發指南](docs/開發指南.md)。

## 技術

- **前端與後端：** Nuxt 4
- **樣式：** Tailwind CSS v4、shadcn-vue
- **資料庫：** Supabase（PostgreSQL 17）
- **登入與通知：** LINE Login、LINE Messaging API
- **付款：** 綠界金流
- **部署：** Vercel（後端在東京）
- **測試：** Vitest（單元測試）、Playwright＋playwright-bdd（BDD 情境）

## 文件

| 想知道 | 看這裡 |
|---|---|
| 要做什麼、每條規則和理由 | [01 需求書](docs/01_需求書.md)、[02 需求與規格書](docs/02_需求與規格書.md) |
| 有哪些頁面 | [03 網頁導覽圖](docs/03_網頁導覽圖.md) |
| 資料庫、API、外部服務怎麼串 | [04 系統設計](docs/04_系統設計.md) |
| 現在做到哪、下一步 | [目前進度](docs/目前進度.md) |
| 13 週時程、每週做什麼 | [時程](docs/目前進度.md#時程) |
| 為什麼這樣決定 | [決策紀錄](docs/決策紀錄.md) |
| BDD 情境 | [features/README.md](features/README.md) |
| 在本機開發、跑測試 | [開發指南](docs/開發指南.md) |
| 資料庫 migration | [supabase/README.md](supabase/README.md) |
| 所有文件的清單 | [docs/README.md](docs/README.md) |
