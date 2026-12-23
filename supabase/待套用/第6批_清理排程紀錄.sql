-- 第 6 批：清理排程的執行紀錄（12/23 專案檢查找到的）
-- pg_cron 每跑一次就在 cron.job_run_details 記一列，不會自己刪。12/23 查正式資料庫：24 天 7.5 萬列、29 MB，
-- 佔整個資料庫（44 MB）的一大半；每分鐘的排程不停，約一年會用滿免費方案的 500 MB，滿了網站就不能寫入。
-- 每天台灣 04:00（UTC 20:00）刪掉 14 天以前的，留兩週給出問題時查。
-- 只刪排程自己的執行紀錄，不碰預約、付款、操作紀錄。空出來的位置會重複使用，資料庫不再一直變大。
-- 套用時搬到 supabase/migrations/，檔名要有 enable_cron，GitHub Actions 的臨時資料庫才會跳過。跟網站的程式無關，部署前後套用都可以。

select cron.schedule('cleanup-cron-logs', '0 20 * * *', $$
  delete from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '14 days'
$$);
