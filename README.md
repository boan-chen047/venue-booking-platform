# 線上場地預約與付款管理平台

[![CI](https://github.com/boan-chen047/venue-booking-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/boan-chen047/venue-booking-platform/actions/workflows/ci.yml)

給運動場館用的線上預約網站。顧客用手機或電腦看哪些場地有空，選好時段就能預約、付款，要取消也可以自己退款；場館人員在後台管理場地、預約、款項和會員。

**網站：** [venue-booking-platform-w1wg.vercel.app](https://venue-booking-platform-w1wg.vercel.app)

| 想知道 | 看這裡 |
|---|---|
| 怎麼預約、有哪些規則 | [使用這個網站](#使用這個網站)、[使用規則與取消退款](https://venue-booking-platform-w1wg.vercel.app/rules)、[隱私權說明](https://venue-booking-platform-w1wg.vercel.app/privacy) |
| 專案要做什麼 | [需求書](docs/01_需求書.md)（[PDF](docs/01_需求書.pdf)）、[需求與規格書](docs/02_需求與規格書.md) |
| 有哪些頁面 | [網頁導覽圖](docs/03_網頁導覽圖.md) |
| 系統怎麼設計 | [系統設計](docs/04_系統設計.md)、[決策紀錄](docs/決策紀錄.md) |
| 做到哪裡 | [每週進度](docs/目前進度.md#時程)、[各功能進度](docs/目前進度.md#各功能進度)、[已知問題](docs/目前進度.md#已知問題) |
| 怎麼在自己的電腦開發 | [在自己的電腦跑起來](#在自己的電腦跑起來)、[開發指南](docs/開發指南.md)、[資料庫](supabase/README.md) |
| 怎麼測試 | [功能情境](features/README.md)、[SIT 測試計畫](docs/SIT測試計畫.md)與[報告](docs/SIT測試報告.md)、[自動檢查結果](https://github.com/boan-chen047/venue-booking-platform/actions) |
| 其他文件 | [文件目錄](docs/README.md) |

![首頁：選日期、時間和場地類型，直接看到哪些場地空著](docs/images/畫面_首頁.webp)

> **目前是測試版，還沒有正式營業。** 場地和空檔都可以自由瀏覽，登入和預約還沒有對外開放。付款和退款都是模擬的，不會真的收錢或轉帳；頁尾的電話和地址是範例。

---

## 使用這個網站

畫面裡的姓名、電話、帳號和金額都是示範資料。點圖可以放大。

### 顧客怎麼預約

<table>
<tr>
<td width="33%" valign="top"><b>1. 找場地</b><br>在首頁選日期、時間和類型，點場地看照片、設備和價格。不用登入<br><br><img src="docs/images/畫面_場地頁.webp" width="250" alt="1. 找場地的畫面"></td>
<td width="33%" valign="top"><b>2. 選時段</b><br>同一個場地連續 1～3 小時。已經被訂走的，按「看其他時段」找空檔<br><br><img src="docs/images/畫面_選時段.webp" width="250" alt="2. 選時段的畫面"></td>
<td width="33%" valign="top"><b>3. 登入</b><br>用 LINE 登入。第一次要同意隱私權說明，填姓名和手機號碼<br><br><img src="docs/images/畫面_第一次登入.webp" width="250" alt="3. 登入的畫面"></td>
</tr>
<tr>
<td width="33%" valign="top"><b>4. 付款</b><br>時段保留 15 分鐘，在時間內線上付款，預約就成立<br><br><img src="docs/images/畫面_付款結果.webp" width="250" alt="4. 付款的畫面"></td>
<td width="33%" valign="top"><b>5. 拿收據</b><br>付款成功就有收據，可以列印<br><br><img src="docs/images/畫面_付款收據.webp" width="250" alt="5. 拿收據的畫面"></td>
<td width="33%" valign="top"><b>6. 查看預約</b><br>成立的預約都在「我的預約」，每一筆可以各自取消<br><br><img src="docs/images/畫面_我的預約.webp" width="250" alt="6. 查看預約的畫面"></td>
</tr>
<tr>
<td width="33%" valign="top"><b>7. 取消與退款</b><br>填退款帳戶後送出，系統自動轉帳，全額退款<br><br><img src="docs/images/畫面_取消預約.webp" width="250" alt="7. 取消與退款的畫面"></td>
<td width="33%" valign="top"><b>8. 付／退款</b><br>還沒付的款項可以繼續付，退款進度也在這裡<br><br><img src="docs/images/畫面_付退款.webp" width="250" alt="8. 付／退款的畫面"></td>
<td width="33%" valign="top"><b>9. 退款收據</b><br>退款完成後可以查看和列印<br><br><img src="docs/images/畫面_退款收據.webp" width="250" alt="9. 退款收據的畫面"></td>
</tr>
<tr>
<td width="33%" valign="top"><b>10. 個人資料</b><br>修改姓名和電話、加入 LINE 好友、刪除帳號<br><br><img src="docs/images/畫面_個人資料.webp" width="250" alt="10. 個人資料的畫面"></td>
<td width="33%" valign="top"><b>11. LINE 提醒與選單</b><br>加入好友後，場次前一天晚上 9 點會收到提醒；聊天室下方的選單可以直接打開首頁和「我的預約」<br><br><img src="docs/images/LINE圖文選單.png" width="250" alt="LINE 聊天室下方的選單"></td>
</tr>
</table>

### 預約規則

| 項目 | 規則 |
|---|---|
| 可以預約的日期 | 今天起 30 天內，開場前 15 分鐘截止 |
| 還沒付款的預約 | 同時最多 2 筆，付款或取消後才能再預約 |
| 付款期限 | 送出後 15 分鐘，逾時會自動取消，時段開放給其他人 |
| 取消與退款 | 開場前 15 分鐘以前都可以取消，全額退到你填的銀行帳戶。有好幾筆預約可以選要取消哪一筆，但同一筆不能只取消其中一小時 |
| 沒有付款 | 同一個月累計 3 次逾時沒付款，暫停預約 1 個月 |
| 一直取消 | 同一天取消 5 筆還沒付款的預約，暫停預約 3 天 |

完整規則在網站的[使用規則與取消退款](https://venue-booking-platform-w1wg.vercel.app/rules)，個人資料怎麼保存、怎麼刪除在[隱私權說明](https://venue-booking-platform-w1wg.vercel.app/privacy)。

### 場館人員可以做什麼

用管理者的 LINE 帳號登入後，就能使用後台的 9 個頁面：

<table>
<tr>
<td width="50%" valign="top"><b>預約總覽</b><br>看每天各場地的預約，依場地、狀態或顧客姓名找<br><br><img src="docs/images/畫面_後台_預約總覽.webp" width="420" alt="預約總覽的畫面"></td>
<td width="50%" valign="top"><b>場地設定</b><br>新增、修改、停用場地，調整價格和開放時間，上傳照片，設定暫停開放的時段<br><br><img src="docs/images/畫面_後台_場地設定.webp" width="420" alt="場地設定的畫面"></td>
</tr>
<tr>
<td width="50%" valign="top"><b>公告</b><br>發布首頁公告，設定顯示期間和順序<br><br><img src="docs/images/畫面_後台_公告.webp" width="420" alt="公告的畫面"></td>
<td width="50%" valign="top"><b>付款記錄</b><br>查每一筆付款，金額不符等需要處理的標紅色<br><br><img src="docs/images/畫面_後台_付款記錄.webp" width="420" alt="付款記錄的畫面"></td>
</tr>
<tr>
<td width="50%" valign="top"><b>退款記錄</b><br>需要處理的退款集中在「要處理」，其他的可以依日期查<br><br><img src="docs/images/畫面_後台_退款記錄.webp" width="420" alt="退款記錄的畫面"></td>
<td width="50%" valign="top"><b>報表</b><br>每日、每月、每年的收款、退款、熱門時段和場地使用率<br><br><img src="docs/images/畫面_後台_報表.webp" width="420" alt="報表的畫面"></td>
</tr>
<tr>
<td width="50%" valign="top"><b>會員管理</b><br>查會員資料和他的預約、付款、退款，停權或解除限制<br><br><img src="docs/images/畫面_後台_會員管理.webp" width="420" alt="會員管理的畫面"></td>
<td width="50%" valign="top"><b>操作紀錄</b><br>看哪位管理者在什麼時候改了什麼<br><br><img src="docs/images/畫面_後台_操作紀錄.webp" width="420" alt="操作紀錄的畫面"></td>
</tr>
<tr>
<td width="50%" valign="top"><b>排程紀錄</b><br>看每天的資料備份和 LINE 提醒有沒有成功<br><br><img src="docs/images/畫面_後台_排程紀錄.webp" width="420" alt="排程紀錄的畫面"></td>
</tr>
</table>

釋放逾時的時段、轉帳退款、累計未付款次數、LINE 提醒和每天備份，系統都會自動處理。

---

## 接手這個專案

### 目前做到哪裡

這是 13 週的專題（2026/10/05–2027/01/03），目前在第 12 週。上面介紹的顧客功能和後台功能都已經上線，還沒做的有：

| 項目 | 說明 |
|---|---|
| 刪除場地 | 目前用「停用場地」代替，停用後顧客就看不到 |
| 清除過期資料 | 退款帳號和收據姓名保存滿 5 年後自動清除 |
| 壓力測試、監控與告警 | 目標寫在[需求與規格書](docs/02_需求與規格書.md)的非功能需求 |
| 使用手冊 | 給顧客和場館人員的操作說明 |

### 正式營業前一定要做

1. **把測試移到獨立的資料庫。** 現在自動測試直接跑在正式資料庫上，會建立又刪除測試場地；真的顧客如果訂到測試場地，他的預約會一起被刪掉。
2. **換成正式的綠界帳號。** 目前用的是綠界的測試環境。換掉 `ECPAY_` 開頭的金鑰，並把 `ECPAY_ENV` 改成 `production`。
3. **接上真的銀行轉帳。** 退款目前接的是模擬銀行，不會真的把錢轉給顧客。程式在 `server/utils/bank.ts`。
4. **開放 LINE 登入。** 到 LINE Developers 把登入用的 channel 從 Developing 改成 Published，否則一般顧客無法登入。
5. **設定 Vercel 防火牆，並完成壓力測試。** 網站本身會限制每個人的請求次數，但用程式同時送出大量請求要靠防火牆擋，設定值在[開發指南](docs/開發指南.md#請求次數限制)。
6. **換掉範例資料：** 頁尾的電話和地址、場地照片、公告。

### 在自己的電腦跑起來

需要 Node 24.15 以上、pnpm 10，和一個自己的 Supabase 專案。

```bash
pnpm install
cp .env.example .env   # 填入 SUPABASE_URL、SUPABASE_SECRET_KEY、SESSION_SECRET
pnpm dev               # http://localhost:3000
```

- 第一次要先建立資料表，步驟在 [supabase/README.md](supabase/README.md)。**請用自己的 Supabase 專案，不要連到正式資料庫**；套用後要關掉 6 個會呼叫正式網站的排程，指令也在那一頁。
- 開發時不用申請 LINE 金鑰，打開 `/dev/login` 就能選一個假的帳號登入，包含管理者。
- 每個環境變數的用途、綠界測試卡號和常見問題，在[開發指南](docs/開發指南.md)。

### 常用指令

| 指令 | 做什麼 |
|---|---|
| `pnpm test` | 單元測試 |
| `pnpm lint`、`pnpm typecheck` | 程式碼檢查、型別檢查 |
| `pnpm build` | 建置正式版 |
| `pnpm test:bdd` | 用瀏覽器走完每個功能的情境，手機和電腦各一次，約 40 分鐘。會寫入 `.env` 連到的資料庫，執行前先看[開發指南](docs/開發指南.md)的注意事項 |

### 系統怎麼組成

![系統架構圖](docs/images/系統架構圖.svg)

| 用途 | 使用的服務或技術 |
|---|---|
| 網頁和後端 | Nuxt 4（Vue 3、TypeScript），放在 Vercel 東京機房 |
| 畫面樣式 | Tailwind CSS v4、shadcn-vue |
| 資料庫、照片、定時工作 | Supabase（PostgreSQL 17） |
| 登入、提醒 | LINE Login、LINE Messaging API |
| 付款 | 綠界金流 |
| 備份 | Google 雲端硬碟 |

程式碼的資料夾：

| 資料夾 | 內容 |
|---|---|
| `app/` | 網頁畫面 |
| `server/` | 後端 API，以及綠界、LINE、備份的串接 |
| `shared/` | 前後端共用的規則，例如時段和狀態的判斷 |
| `supabase/` | 資料庫結構的每一次變更 |
| `features/`、`tests/` | 用中文寫的功能情境，和各種測試 |
| `docs/` | 需求、設計和決策紀錄 |

### 部署

- 推送到 `master`，Vercel 就會自動更新正式網站。GitHub Actions 會同時檢查程式碼、跑單元測試和資料庫測試，但**部署不會等檢查結果**，所以推送前請先在本機跑過。
- 資料庫的變更不會自動套用，要照 [supabase/README.md](supabase/README.md) 手動執行，而且要在推送程式之前先套用。

### 交接時要移轉的帳號

金鑰不在程式碼裡，由目前的負責人直接交接。

| 服務 | 用來做什麼 |
|---|---|
| GitHub | 程式碼和自動檢查 |
| Vercel | 網站、正式環境的環境變數、防火牆規則 |
| Supabase | 資料庫、照片、定時工作 |
| LINE Developers、LINE 官方帳號 | 登入、加入好友、提醒、聊天室的選單 |
| 綠界 | 目前用公開的測試帳號，正式營業時要自己申請 |
| Google Cloud、Google 雲端硬碟 | 每日備份 |
