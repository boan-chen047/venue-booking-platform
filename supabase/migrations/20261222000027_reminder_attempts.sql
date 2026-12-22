-- 027 前一天 LINE 提醒（E2）：推播次數上限改成 4
-- 11/26 決定「重試 3 次」＝第一次加重試 3 次，共推 4 次（跟退款「自動重轉最多 3 次」同一種算法）；
-- 第 1 支建表時寫的是 0～3，第 4 次會寫不進去。
-- 只放寬限制，不動任何資料；舊程式沒有用到這張表。

alter table public.line_reminders drop constraint chk_reminders_attempts;
alter table public.line_reminders add constraint chk_reminders_attempts check (attempts between 0 and 4);

comment on column public.line_reminders.attempts is '推播了幾次（含第一次）。失敗由每分鐘的排程重試，最多重試 3 次，共 4 次';
