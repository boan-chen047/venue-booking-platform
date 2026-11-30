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

-- 018 把場地照片的儲存空間寫進 storage.buckets。Supabase 本來就有這張表（Storage 用的），
-- 一般的 PostgreSQL 沒有，這裡只建 018 會用到的幾個欄位，讓 migration 套得上去。
create schema if not exists storage;
create table if not exists storage.buckets (
  id                 text primary key,
  name               text not null,
  public             boolean default false,
  file_size_limit    bigint,
  allowed_mime_types text[]
);
