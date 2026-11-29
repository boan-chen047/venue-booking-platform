-- 014 打開正式環境的排程，第 3 批：每 5 分鐘查付款
-- 原本是 supabase/待套用/第3批_查付款.sql。11/29 使用者決定第 8 週收尾時跟第 2 批一起打開。
-- 用第 1 批設好的同一把排程密鑰（Vault 的 cron_secret）。
-- 每次只挑到了查詢時間的訂單（付款確認中從導回起第 10、20、40 分鐘；已失效沒導回的從付款建立起第 20、40 分鐘），
-- 每筆最多查 3 次，不會因為查太頻繁被綠界擋 30 分鐘。跳過測試帳號的付款。
--
-- 怎麼驗證：付款確認中（綠界導回了、通知沒到）在公開網站很難故意做出來，主要靠 BDD；
-- 套完看 net._http_response 有沒有每 5 分鐘一筆 200、Vercel 的紀錄沒有錯誤。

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
