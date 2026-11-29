-- 012 打開正式環境的排程，第 1 批：每分鐘查退款（11/28 決定分三批打開，每批在公開網站驗證過再開下一批）
--   第 1 批 查退款（這支）  第 2 批 逾時釋放、每月 1 日歸零  第 3 批 查付款
-- 原本是 supabase/待套用/第1批_查退款.sql。
--
-- 前置（11/29 你已設好，密鑰的值沒經過我）：Vercel 的 CRON_SECRET（Production）、Supabase Vault 的 cron_secret，兩邊同一把。
-- 正式環境的 /api/cron/confirm-refunds 會跳過測試帳號（test- 開頭）的退款，所以 BDD 照樣可以在正式資料庫跑。
--
-- 套完怎麼驗證（公開網站）：取消一筆已付款的預約，退款帳號填台北富邦 012 的 123456789999（逾時、但其實已轉出），
-- 看到「退款確認中」就離開結果頁；1～2 分鐘後回「我的預約」，應該顯示退款成功、有退款收據。
-- 也可以查 net._http_response：排程送出的請求回 200 代表兩邊的密鑰一致，回 401 代表不一致。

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
