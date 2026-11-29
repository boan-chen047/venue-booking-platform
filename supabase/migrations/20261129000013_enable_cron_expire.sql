-- 013 打開正式環境的排程，第 2 批：每分鐘逾時釋放、每月 1 日未付款次數歸零
-- 原本是 supabase/待套用/第2批_逾時釋放與歸零.sql。11/29 使用者決定第 8 週收尾時第 2、3 批一起打開，
-- 不等第 1 批在公開網站實測（第 1 批的請求 11/29 已確認回 200、兩邊密鑰一致）。
-- 只動資料庫，不經過網站，也不用密鑰。逾時釋放會跳過測試帳號（第 11 支 migration 改的 expire_bookings）。
--
-- 套完怎麼驗證（公開網站，用真的 LINE 帳號）：送出一筆預約不要付款，16 分鐘後到「我的預約」，這筆應該是「已失效」、
-- 個人資料的未付款次數加 1（測完要請管理者把次數改回去，或等每月 1 日歸零）。
-- 也可以查 cron.job_run_details：expire-bookings 每分鐘一筆 succeeded。

select cron.schedule('expire-bookings', '* * * * *', $$select public.expire_bookings()$$);

-- pg_cron 用 UTC：台灣時間 00:00 是 UTC 前一天 16:00。每天這時候跑，台灣日期是 1 日才歸零
-- （不用「每月最後一天 16:00」的寫法：大小月、閏年都不用另外算）
select cron.schedule('reset-unpaid', '0 16 * * *', $$
  select public.reset_unpaid_counts()
   where extract(day from now() at time zone 'Asia/Taipei') = 1
$$);
