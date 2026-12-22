-- 029 每日備份漏跑時補做（E4，12/22 專案檢查找到的）
-- 原本每天只在 00:00 呼叫一次網站：那一分鐘剛好在部署、或網站沒回應，就沒有備份、也沒有紀錄，後台看不出來、也不能補。
-- 加一個排程，台灣 00:10、00:30、06:10、06:30（UTC 16:10、16:30、22:10、22:30）再呼叫，帶 catch_up：
-- 前一天已經備份成功的就跳過；沒有紀錄或失敗的再做一次（每月 1 日的月報表也一樣）。
-- 原本 00:00 的 daily-backup（第 23 支）不動。檔名有 enable_cron，GitHub Actions 的臨時資料庫會跳過。
--
-- 舊版網站不認得 catch_up，會整個重做一次、覆蓋同一份檔案，不會重複，所以部署前後套用都可以。

select cron.schedule('daily-backup-catch-up', '10,30 16,22 * * *', $$
  select net.http_post(
    url := 'https://venue-booking-platform-w1wg.vercel.app/api/cron/backup',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{"catch_up": true}'::jsonb,
    timeout_milliseconds := 60000
  )
$$);
