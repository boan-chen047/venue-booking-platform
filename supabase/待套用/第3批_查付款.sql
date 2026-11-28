-- 打開正式環境的排程，第 3 批：每 5 分鐘查付款（草稿：還沒套用，db push 不會套到）
--
-- 第 2 批驗證過才開這一批。用第 1 批設好的同一把排程密鑰。
-- 每次只挑到了查詢時間的訂單（付款確認中從導回起第 10、20、40 分鐘；已失效沒導回的從付款建立起第 20、40 分鐘），
-- 每筆最多查 3 次，不會因為查太頻繁被綠界擋 30 分鐘。跳過測試帳號的付款。
-- 套法：改名成 supabase/migrations/<日期時間>_enable_cron_payments.sql，給我看過、你同意後用 supabase db push 套用。
--
-- 怎麼驗證：付款確認中（綠界導回了、通知沒到）在公開網站很難故意做出來，主要靠 BDD；
-- 套完看 Vercel 的紀錄有沒有每 5 分鐘一次的 /api/cron/query-payments、沒有錯誤。

select cron.schedule('query-payments', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://venue-booking-platform-w1wg.vercel.app/api/cron/query-payments',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
$$);
