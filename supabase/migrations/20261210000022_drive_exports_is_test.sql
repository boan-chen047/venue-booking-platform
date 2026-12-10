-- 022 備份紀錄分開測試與正式（E4 資料備份，12/10）
--
-- BDD 在正式資料庫上跑，情境的日期跟著真的今天走：測試的「每日備份」會備份真的昨天，
-- 寫進 drive_exports 的就是跟正式排程同一天（同一個 period）的那一筆，(period_type, period) 唯一，
-- 測試會蓋掉正式的紀錄（例如把「12/09 成功」改成測試的假結果）。
-- 加 is_test：開發模式（BDD）寫 true、正式環境寫 false，唯一改成 (period_type, period, is_test)，兩邊各存各的。
-- 後台「排程紀錄」只列跟自己同一邊的（正式網站只看正式的）。12/10 使用者同意。
--
-- 只加欄位、換唯一限制，原本的資料不動（正式庫這張表目前是空的）。

alter table public.drive_exports add column is_test boolean not null default false;

alter table public.drive_exports drop constraint uq_exports_period;
alter table public.drive_exports add constraint uq_exports_period unique (period_type, period, is_test);

comment on column public.drive_exports.is_test is '開發模式（BDD）寫的測試紀錄；正式環境是 false。唯一限制含這欄，測試不會蓋掉正式的紀錄';
