-- 打開正式環境的排程，第 5 批：前一天的 LINE 提醒（E2）
--   send-reminders   每天台灣 21:00（pg_cron 用 UTC：13:00）推播隔天的場次；21:10、21:30 再跑兩次，補 21:00 漏跑的。
--                    提醒過的預約已經有紀錄，會跳過，不會收到第二則
--   retry-reminders  每分鐘重試沒送成功的；沒有要重試的就不呼叫網站
--
-- 前置，三項都做好才套用：
--   1 新版網站已經部署（有 /api/cron/send-reminders、/api/cron/retry-reminders）
--   2 Vercel 的環境變數 LINE_MESSAGING_CHANNEL_ACCESS_TOKEN（Production）已設定，並重新部署
--   3 第 27 支 migration 已套用
-- 套用時搬到 supabase/migrations/，檔名要有 enable_cron（GitHub Actions 的臨時資料庫沒有排程，會跳過這種檔名）。
--
-- 怎麼驗證：加了官方帳號好友的會員，隔天有一筆已付款的預約，21:00 會收到一則提醒；
-- line_reminders 那筆預約的 status 是 sent。net._http_response 看得到 21:00 那一筆 200。

select cron.schedule('send-reminders', '0,10,30 13 * * *', $$
  select net.http_post(
    url := 'https://venue-booking-platform-w1wg.vercel.app/api/cron/send-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
$$);

select cron.schedule('retry-reminders', '* * * * *', $$
  select net.http_post(
    url := 'https://venue-booking-platform-w1wg.vercel.app/api/cron/retry-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
  where exists (
    select 1 from public.line_reminders
     where created_at > now() - interval '1 day'
       and (status = 'sending' or (status = 'failed' and attempts < 4))
  )
$$);
