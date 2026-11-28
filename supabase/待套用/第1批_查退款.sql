-- 打開正式環境的排程，第 1 批：每分鐘查退款（草稿：還沒套用，放在 migrations 外面，supabase db push 不會套到）
--
-- 11/28 決定分三批打開，每批在公開網站驗證過再開下一批：
--   第 1 批 查退款（這個檔）  第 2 批 逾時釋放、每月 1 日歸零  第 3 批 查付款
-- 正式排程會跳過測試帳號（test- 開頭）的資料，所以 BDD 照樣可以在正式資料庫跑。
--
-- 套之前要做的事（你來做，密鑰的值不經過我）：
--   1. 產生一把排程密鑰：node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
--   2. Vercel 專案 → Settings → Environment Variables，新增 CRON_SECRET（Production），值是上面那把，然後重新部署
--   3. Supabase 後台 → SQL Editor 執行（把 <密鑰> 換成同一把）：
--        select vault.create_secret('<密鑰>', 'cron_secret', '排程呼叫 /api/cron/ 用的密鑰');
--   4. 把這個檔改名成 supabase/migrations/<日期時間>_enable_cron_refunds.sql，給我看過、你同意後用 supabase db push 套用
--
-- 套完怎麼驗證（公開網站）：取消一筆已付款的預約，退款帳號填台北富邦 012 的 123456789999（逾時、但其實已轉出），
-- 看到「退款確認中」就離開結果頁；1～2 分鐘後回「我的預約」，應該顯示退款成功、有退款收據。

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 密鑰從 Vault 讀，不寫在排程指令裡（Supabase 官方文件建議的做法）。
-- pg_net 送出請求後不等回應；每一筆的結果都會寫進資料庫，出錯的記在 Vercel 的紀錄
select cron.schedule('confirm-refunds', '* * * * *', $$
  select net.http_post(
    url := 'https://venue-booking-platform-w1wg.vercel.app/api/cron/confirm-refunds',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
$$);
