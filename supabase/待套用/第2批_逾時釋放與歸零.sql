-- 打開正式環境的排程，第 2 批：每分鐘逾時釋放、每月 1 日次數歸零（草稿：還沒套用，db push 不會套到）
--
-- 第 1 批（查退款）在公開網站驗證過才開這一批。只動資料庫，不經過網站，也不用密鑰。
-- 逾時釋放會跳過測試帳號（第 11 支 migration 改的 expire_bookings）。
-- 套法：改名成 supabase/migrations/<日期時間>_enable_cron_expire.sql，給我看過、你同意後用 supabase db push 套用。
--
-- 套完怎麼驗證（公開網站）：送出一筆預約不要付款，16 分鐘後到「我的預約」，這筆應該是「已失效」、
-- 個人資料的未付款次數加 1（測完要請管理者把次數改回去，或等每月 1 日歸零）。

select cron.schedule('expire-bookings', '* * * * *', $$select public.expire_bookings()$$);

-- pg_cron 用 UTC：台灣時間 00:00 是 UTC 前一天 16:00。每天這時候跑，台灣日期是 1 日才歸零
-- （不用「每月最後一天 16:00」的寫法：大小月、閏年都不用另外算）
select cron.schedule('reset-unpaid', '0 16 * * *', $$
  select public.reset_unpaid_counts()
   where extract(day from now() at time zone 'Asia/Taipei') = 1
$$);
