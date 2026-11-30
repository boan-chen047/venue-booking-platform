-- 資料庫測試（CI 的 PostgreSQL 17）套 migration 之前先跑這個：
-- 建出 Supabase 本來就有的三個角色，002 的權限設定才套得上去。
-- 只給 CI 和本機測試用，正式的 Supabase 專案不用跑（它本來就有）。
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant execute on functions to anon, authenticated, service_role;
