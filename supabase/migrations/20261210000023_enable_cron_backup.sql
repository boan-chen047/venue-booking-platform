-- 023 打開正式環境的排程：每天台灣時間 00:00 備份到 Google Drive（E4 資料備份）
-- 12/10 使用者同意。用第 1 批設好的同一把排程密鑰（Vault 的 cron_secret）。
-- pg_cron 用 UTC：台灣 00:00 ＝ UTC 前一天 16:00，所以寫 '0 16 * * *'。
-- 每次備份前一天新增或有變動的預約、付款、退款；每月 1 日那次另外產生上個月的月報表、刪掉超過 5 年的備份檔。
-- 正式環境不備份測試帳號的資料。
--
-- 怎麼驗證：隔天看後台「排程紀錄」有沒有前一天的「每日備份」「成功」，
-- 或查 net._http_response 有沒有 00:00 那一筆 200。12/10 套之前已手動呼叫一次（12/09 成功）。

select cron.schedule('daily-backup', '0 16 * * *', $$
  select net.http_post(
    url := 'https://venue-booking-platform-w1wg.vercel.app/api/cron/backup',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
$$);
