# 資料庫

資料表的 SQL 放在 `migrations/`，不在 Supabase 後台手動改表。Supabase 專案是 `dblimiqbzxnfmuzfyamd`（東京）。資料表設計和每個決定的理由在 [04 系統設計](../docs/04_系統設計.md)第一章。

## Migration

每支 migration 改一次資料庫，照檔名的順序套用。檔名最後的數字是第幾支：文件裡寫「第 21 支」或「migration 021」，指的就是 `20261207000021_payment_consistency.sql`。「套用」欄的 ✅ 表示已經套到正式資料庫。

| 檔案 | 內容 | 套用 |
|---|---|---|
| `20261112000001_tables.sql` | 13 張資料表、限制、索引 | ✅ |
| `20261112000002_security.sql` | 開 RLS、收回公開角色的權限，只有後端能存取 | ✅ |
| `20261112000003_triggers.sql` | 自動更新 `updated_at`、操作紀錄不可修改 | ✅ |
| `20261112000004_banks.sql` | 10 家銀行的代號與帳號位數 | ✅ |
| `20261112000005_booking_functions.sql` | 送出預約、釋放逾時預約的資料庫函式 | ✅ |
| `20261113000006_payment_functions.sql` | 綠界付款：建立付款、付款確認中、付款失敗、入帳並產生收據 | ✅ |
| `20261114000007_unpaid_count_rules.sql` | 未付款次數與晚到的付款的新規則：禁約時次數不歸零、扣回只扣同一個月、場次已開始的晚到付款改為待退款；每月歸零的函式 | ✅ |
| `20261116000008_cancel_refund_functions.sql` | 取消與退款：取消、填退款帳戶、退款成功與失敗、改確認中、自動重轉的函式；模擬銀行的轉帳紀錄表。11/26 加上：帳號的禁約原因 `ban_reason`、今天取消了幾筆待付款 `pending_cancels_today`、第 5 次取消禁約 3 天、逾時禁約記原因。11/27 改：退款帳號不加密，`refunds.account_no_encrypted`（bytea）改成 `account_no`（text） | ✅ 11/27 套用（用 `supabase db push`） |
| `20261127000009_late_payment_on_stale_pending.sql` | 期限過了、排程還沒改成已失效的待付款收到付款時，先照逾時處理，再走「期限過了才付款」的規則（場次已開始、時段被占 → 待退款）。只改 `mark_paid`，從 007 複製再加 4 行（決策紀錄 Q12） | ✅ 11/27 套用（用 `supabase db push`） |
| `20261127000010_scheduled_jobs.sql` | 排程要用的兩支函式：付款確認中查了 3 次都沒付款的收尾（`expire_confirming_booking`，不算未付款次數）；送出預約前先處理自己過期的待付款（`expire_user_bookings`）。PGlite 驗證 30 項 | ✅ 11/28 |
| `20261128000011_cron_skip_test_accounts.sql` | 每分鐘的逾時釋放（`expire_bookings`）跳過 `test-` 開頭的測試帳號，正式排程才不會打亂在正式資料庫跑的 BDD。PGlite 驗證 7 項 | ✅ 11/29 |
| `20261129000012_enable_cron_refunds.sql` | 打開正式排程第 1 批：每分鐘查退款（`confirm-refunds`，pg_net 呼叫網站的 `/api/cron/confirm-refunds`，密鑰從 Vault 讀）。前置：Vercel 的 `CRON_SECRET` 和 Vault 的 `cron_secret` 是同一把，由開發者手動設定 | ✅ 11/29，請求回 200 |
| `20261129000013_enable_cron_expire.sql` | 第 2 批：每分鐘逾時釋放（`expire-bookings`）、每天 UTC 16:00 檢查台灣日期是 1 日就歸零未付款次數（`reset-unpaid`）。只動資料庫。**更正（11/30）**：檔案開頭的驗證步驟寫「個人資料的未付款次數加 1」，個人資料頁其實沒有顯示次數，要到後台「會員管理」點進那個帳號看（檔案已套用，不改檔，在這裡更正） | ✅ 11/29 |
| `20261129000014_enable_cron_payments.sql` | 第 3 批：每 5 分鐘查付款（`query-payments`，呼叫 `/api/cron/query-payments`） | ✅ 11/29 |
| `20261130000015_payment_edge_cases.sql` | 付款三項例外情況（決策紀錄 11/30）：`users.unpaid_month`（次數算進付款期限那個月）、`reset_unpaid_counts` 只清舊月份；新增 `finish_confirming_query`（第 3 次查詢加次數和失效同一個交易）、`undo_unpaid_count`、`taipei_month`；`mark_payment_returned` 期限過了先逾時；`mark_payment_failed` 還有別筆期限內導回的在等確認就不退回；排程和 `finish_confirming_query` 只把期限內導回的當付款確認中、`mark_paid` 開場後照樣成立也只給期限內導回的；開頭會檢查舊版留下的付款確認中預約，有就整支停下；`mark_paid` 先比對金額、多 `p_paid_at` 參數（drop 舊的 4 個參數版本）。PGlite 驗證 88 項。**要先套這支再推程式**：新程式會呼叫 `finish_confirming_query`、帶 `p_paid_at`；舊程式在新資料庫上照常能跑。**新程式部署完再用開頭檢查的同一個條件查一次（唯讀）**：套用到部署之間舊程式還在跑，舊排程分兩步寫入中途出錯時，仍可能留下沒有期限內導回付款的付款確認中預約，查到就人工處理 | ✅ 11/30（套用前後各查一次，沒有舊版留下的付款確認中） |
| `20261130000016_venue_locks.sql` | 後台 D1 開放前的前置修正（決策紀錄 11/30）：`create_booking` 讀場地加 `for share`、用實際時間再擋截止、釋放過期待付款先鎖預約再照編號鎖會員；`mark_paid` 已失效的預約先鎖場地再拿收據編號，場地停用或時段不在開放時間內改待退款、用實際時間判斷開場；`expire_bookings`、`expire_user_bookings` 改成先鎖預約再鎖會員。PGlite 驗證 14 項；相關 BDD 153 個通過 | ✅ 11/30 |
| `20261130000017_admin_venues.sql` | 後台場地設定與操作紀錄（D1、E3）：`admin_lock`（確認操作人是管理者）、`admin_audit`（寫操作紀錄）、`venue_booking_conflicts`（已經有預約的清單）、`admin_create_venue`、`admin_update_venue`、`admin_create_closure`、`admin_cancel_closure`；每支在同一個交易檢查、寫入、記紀錄，被擋下的不記；另外 `mark_paid`、`mark_payment_returned` 改成先鎖場地、用實際時間判斷期限，`expire_booking` 改成用實際時間判斷逾時。PGlite 驗證 38 項；瀏覽器用 TEST 帳號實測、相關 BDD 153 個通過 | ✅ 11/30 |
| `20261201000018_venue_photos.sql` | 場地照片（D1 規則 5）：建 Storage 的公開儲存空間 `venue-photos`（只收 JPG、PNG、WebP、每個 5MB 以內，沒有給訪客和登入者寫入的權限）；`admin_add_venue_photo`、`admin_delete_venue_photo`、`admin_move_venue_photo`，同一個交易確認管理者、鎖場地、改 `photo_urls`、記操作紀錄。PGlite 驗證 18 項 | ✅ 12/01 |
| `20261201000019_ban_month_taipei.sql` | 未付款禁約「一個月後的同一天」照台灣時間算：`expire_booking` 只改禁約到期日那一行（原本照 UTC 日曆加，台灣時間 00:00～08:00 被禁約的（UTC 還是前一天），遇到月底換算時到期日可能提早或延後：例如 12/01 01:20 → 12/31（少 1 天）、3/01 07:59 → 3/29（少 3 天）、1/31 01:20 → 3/01（多 1 天））。PGlite 驗證 5 項 | ✅ 12/01 |
| `20261201000020_photo_size_4_5mb.sql` | 場地照片每張上限從 5MB 改成 4.5MB（12/01 需求方決定）：只改儲存空間 `venue-photos` 的 `file_size_limit` 為 4718592 | ✅ 12/02 |
| `20261207000021_payment_consistency.sql` | 付款、退款、綠界一致性修正（決策紀錄 12/07，需求方要求收退兩邊、綠界都符合 ACID）：所有金流函式統一鎖順序「預約 → 付款 → 退款 → 會員 → 場地 → 時段 → 收據編號」，期限和開場用拿到鎖之後的時間判斷；重複付款照樣入帳、顧客填帳戶退回；金額不符記在付款上、後台標紅；綠界通知處理完才標記，中途失敗由排程重播；付款查詢加領取時間，兩輪排程不會同時問同一筆；付款建立後 2、24 小時再對帳；後台付款、退款「重新查詢」；收據編號過 9999 不截斷。資料庫測試 30 條（`tests/db/payment_consistency.test.ts`），Codex、agy 審 7 輪 | ✅ 12/07 22:10 套用，12/08 01:01 部署程式 |
| `20261210000022_drive_exports_is_test.sql` | E4 資料備份：備份紀錄表 `drive_exports` 加「是不是測試」（`is_test`），BDD 在正式資料庫跑的測試備份不會蓋掉同一天正式排程的紀錄 | ✅ 12/10 |
| `20261210000023_enable_cron_backup.sql` | 打開正式排程第 4 批：每天台灣 00:00（UTC 16:00）備份前一天的預約、付款、退款到 Google 雲端硬碟（`daily-backup`，呼叫 `/api/cron/backup`）。前置：正式環境手動備份 12/09 成功（需求方同意） | ✅ 12/10，12/11 00:00 第一次自動備份成功 |
| `20261221000024_member_admin_and_deletion.sql` | 會員管理（D4）和刪除帳號（A2）：停權、解除停權、提前解除禁約的函式（同一個交易寫操作紀錄）；申請刪除帳號、還沒處理完的項目、滿 30 天清空個資的函式，和每天台灣 00:05 的排程 `purge-deleted-accounts`；「是不是測試帳號」改成當過就一直是，刪除帳號後也認得出來 | ✅ 12/21 |
| `20261221000025_admin_announcements.sql` | 後台公告（D5）：`announcements` 加 `sort_order`（手動排序，12/21 使用者決定；舊公告照開始日由新到舊編號）；`admin_create_announcement`（排最前面）、`admin_update_announcement`（只記改了的欄位，沒改不寫）、`admin_delete_announcement`、`admin_move_announcement`（跟還沒結束的旁邊那一則對調），同一個交易確認管理者、鎖公告表、寫入、記操作紀錄。顯示期間用台灣日期（結束日隔天 00:00 結束）。**要先套這支再推程式**：新程式的首頁和後台列表都照 `sort_order` 排 | ✅ 12/21（用 `supabase db push`） |
| `20261222000026_announcement_times.sql` | 公告的顯示期間精確到分（D5）：新增收時間的 `admin_create_announcement`、`admin_update_announcement`；第 25 支收日期的兩支改成換算後呼叫新的，舊程式照常能用。操作紀錄改記開始、結束的時間。資料表不變。**要先套這支再推程式** | ✅ 12/22（用 `supabase db push`） |
| `20261222000027_reminder_attempts.sql` | 前一天 LINE 提醒（E2）：`line_reminders.attempts` 的上限從 3 改成 4（第一次＋重試 3 次） | ✅ 12/22 |
| `20261222000028_account_open_items_fix.sql` | 刪除帳號前「還沒處理完的項目」修正兩個錯（A2）：退款失敗過、後來成功的不再擋住刪除和 30 天後的清空；重複付款還沒填退款帳戶的要擋下。只重新定義 `account_open_items`，資料不動，不用配合部署。資料庫測試 14 條（`tests/db/account_deletion.test.ts`） | ✅ 12/22 |
| `20261222000029_enable_cron_backup_catchup.sql` | 每日備份漏跑時補做（E4）：新增排程 `daily-backup-catch-up`，每天台灣 00:10、00:30、06:10、06:30 再呼叫一次 `/api/cron/backup`，已經備份成功的跳過。原本 00:00 的排程不動 | ✅ 12/22 |
| `20261223000030_enable_cron_reminders.sql` | 打開正式排程第 5 批：前一天的 LINE 提醒（E2）。`send-reminders` 每天 21:00 推播，21:10、21:30 補跑；`retry-reminders` 每分鐘重試沒送成功的 | ✅ 12/23（用 `supabase db push`） |
| `20261223000031_enable_cron_cleanup_logs.sql` | 打開正式排程第 6 批：`cleanup-cron-logs`，每天台灣 04:00 刪掉 14 天以前的排程執行紀錄（`cron.job_run_details`）。不清的話約一年會用滿免費方案的 500 MB | ✅ 12/23（用 `supabase db push`） |
| `seed.sql` | 範例資料：10 個場地（12/01 從 6 個補到 10 個）、2 個開發用帳號、3 則公告。只在資料庫還沒有場地時才新增；正式資料庫的 4 個新場地 12/01 用 SQL 另外補了（見正式資料快照） | ✅ |

正式資料庫的 pg_cron 現在有 10 個排程：`confirm-refunds`（每分鐘查退款）、`expire-bookings`（每分鐘釋放逾時的待付款）、`query-payments`（每 5 分鐘查付款）、`reset-unpaid`（每月 1 日歸零未付款次數）、`daily-backup`（每天 00:00 備份）、`daily-backup-catch-up`（每天 00:10、00:30、06:10、06:30 補做沒成功的備份）、`purge-deleted-accounts`（每天 00:05 清空刪除滿 30 天的帳號）、`send-reminders`（每天 21:00 推播隔天的場次，21:10、21:30 補跑）、`retry-reminders`（每分鐘重試沒送成功的提醒）、`cleanup-cron-logs`（每天 04:00 清掉 14 天前的排程執行紀錄）。前四個 11/29 打開（第 12～14 支），備份 12/10 打開（第 23 支），清空帳號 12/21 打開（第 24 支），備份補做 12/22 打開（第 29 支），LINE 提醒、清理執行紀錄 12/23 打開（第 30、31 支）。

`待套用/` 放還沒套用的 SQL，現在是空的。套用時搬到 `migrations/`。

## 套用到 Supabase

需要 Supabase CLI，第一次要先連結專案。`<專案編號>` 是 Supabase 網址裡的那一串，開發時填自己的專案；正式資料庫是 `dblimiqbzxnfmuzfyamd`，只有要更新正式環境時才連。

```bash
supabase link --project-ref <專案編號>
supabase db push --include-seed
```

**用自己的專案時，套用完要多做一步：** 有 6 個排程會呼叫正式網站的網址（網址寫在 migration 裡）。到自己專案的 SQL Editor 執行下面這段，把它們關掉；其他排程只動自己的資料庫，可以留著。

```sql
select cron.unschedule(jobname) from cron.job
where jobname in ('confirm-refunds', 'query-payments', 'daily-backup', 'daily-backup-catch-up', 'send-reminders', 'retry-reminders');
```

如果要架另一個正式網站，改成用自己的網址重新建立這 6 個排程，並在 Vercel 的 `CRON_SECRET` 和 Supabase Vault 的 `cron_secret` 放同一把密鑰。

- `db push` 會依序套用還沒套過的 migration，不能跳過中間某一支。
- `--include-seed` 只有第一次會真的執行範例資料；之後改了 `seed.sql`，CLI 只會更新紀錄、不會重跑，要自己到 Supabase 後台的 SQL Editor 執行新增的那幾段。

## 正式資料快照

BDD 和手動測試都直接在正式資料庫上做（決策紀錄 11/26）。哪些是長久資料、哪些是測完要清掉的紀錄，以及 11/26 當下的場地、帳號、公告，記在 [正式資料快照_2026-11-26.md](正式資料快照_2026-11-26.md)。

## 第一位管理者

先用 LINE 登入一次（這時是顧客），再到 Supabase 後台的 `users` 資料表，把自己那一列的 `role` 改成 `admin`。整個專案只需要做一次。
