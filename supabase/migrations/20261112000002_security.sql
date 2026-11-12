-- 002 鎖住資料庫：只有後端（service_role）能存取
-- 設計見 docs/04_系統設計.md 第一章開頭。
--
-- Supabase 有三個對外的角色：
--   anon          沒登入的人（用寫在前端的公開金鑰）
--   authenticated 用 Supabase Auth 登入的人（這個專案沒用 Supabase Auth，但角色還是存在）
--   service_role  後端專用金鑰，只放在伺服器的環境變數
-- 這個專案的前端不直接連資料庫，所以前兩個角色什麼都不該碰得到。

-- 1. 每張表開 RLS（列層級權限）且不寫任何規則＝anon、authenticated 一列都讀不到、寫不進。
--    service_role 不受 RLS 限制。
alter table public.users                 enable row level security;
alter table public.venues                enable row level security;
alter table public.venue_closures        enable row level security;
alter table public.bookings              enable row level security;
alter table public.booking_slots         enable row level security;
alter table public.payments              enable row level security;
alter table public.payment_notifications enable row level security;
alter table public.banks                 enable row level security;
alter table public.refunds               enable row level security;
alter table public.announcements         enable row level security;
alter table public.audit_logs            enable row level security;
alter table public.line_reminders        enable row level security;
alter table public.drive_exports         enable row level security;

-- 2. 再收回這兩個角色對現有資料表、序號的所有權限。
--    RLS 已經擋住了，這是第二道鎖：就算之後有人不小心加了一條 RLS 規則，也還是沒有權限。
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- 3. 之後新建的資料表、序號也一樣不給（Supabase 預設會自動給這兩個角色，這裡把預設關掉）。
alter default privileges for role postgres in schema public revoke all on tables    from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;

-- 4. 資料庫函式：PostgreSQL 預設「任何角色都能執行」，而公開金鑰可以直接呼叫 public 裡的函式，
--    所以之後新建的函式一律不給 public（所有角色）、anon、authenticated 執行。
--    第一行沒有寫 in schema：PostgreSQL 內建給 public 的執行權限是全域的預設，只能用全域的寫法收回。
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
--    後端要能呼叫
alter default privileges for role postgres in schema public grant execute on functions to service_role;

-- 5. 確認後端角色對現有資料表有完整權限（Supabase 預設已經有，寫出來是為了不依賴預設）
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
