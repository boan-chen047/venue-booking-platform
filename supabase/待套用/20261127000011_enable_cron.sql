-- 011 打開正式環境的排程（草稿：還沒套用，放在 migrations 資料夾外面，supabase db push 不會套到它）
--
-- 什麼時候套：開放給使用者之前，清場完再開（11/26 決定：避免排程在測試中途改到測試資料）。
-- 套之前要做的事（你來做，密鑰的值不經過我）：
--   1. 產生一把排程密鑰：node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
--   2. Vercel 專案 → Settings → Environment Variables，新增 CRON_SECRET（Production），值是上面那把，然後重新部署
--   3. Supabase 後台 → SQL Editor 執行（把 <密鑰> 換成同一把）：
--        select vault.create_secret('<密鑰>', 'cron_secret', '排程呼叫 /api/cron/tick 用的密鑰');
--   4. 把這個檔搬到 supabase/migrations/，給我看過、你同意後用 supabase db push 套用
--
-- 排了 3 個（11/27 你同意的排程方案）：
--   expire-bookings  每分鐘  資料庫直接執行 expire_bookings()：逾時的待付款改成失效、記未付款次數（02 圖 10）
--   reset-unpaid     每天台灣時間 00:00 執行，只有每月 1 日才真的歸零（02「次數每月 1 日歸零」）
--   tick             每分鐘  呼叫 /api/cron/tick：查確認中的退款、查到時間的付款（02 圖 9B、圖 13）
-- 只動資料庫的直接在資料庫跑，Vercel 當掉也照常；要問綠界、銀行的才經過網址。

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('expire-bookings', '* * * * *', $$select public.expire_bookings()$$);

-- pg_cron 用 UTC：台灣時間 00:00 是 UTC 前一天 16:00。每天這時候跑，台灣日期是 1 日才歸零
-- （不用「每月最後一天 16:00」的寫法：大小月、閏年都不用另外算）
select cron.schedule('reset-unpaid', '0 16 * * *', $$
  select public.reset_unpaid_counts()
   where extract(day from now() at time zone 'Asia/Taipei') = 1
$$);

-- 密鑰從 Vault 讀，不寫在排程指令裡（Supabase 官方文件建議的做法）。
-- pg_net 送出請求後不等回應；每一筆的結果 /api/cron/tick 都會寫進資料庫，出錯的記在 Vercel 的紀錄
select cron.schedule('tick', '* * * * *', $$
  select net.http_post(
    url := 'https://venue-booking-platform-w1wg.vercel.app/api/cron/tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
$$);
