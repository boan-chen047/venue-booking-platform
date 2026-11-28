-- 011 每分鐘的逾時釋放跳過測試帳號（11/28 決定：正式排程分批打開，而且不能打亂在正式資料庫跑的 BDD）
--
-- 為什麼：BDD 直接在正式資料庫跑，會把測試預約的送出時間往前調、自己決定什麼時候「排程執行」
-- （例如 E1「禁約期間又逾時一筆」要先送出 A、再送出 B，B 送出時 A 還不能被處理）。
-- 正式的排程每分鐘跑，搶先把測試預約改成失效，測試就會被打亂。
-- 測試帳號的 LINE 編號都是 test- 開頭；真的顧客是 U 開頭，不會被跳過。
--
-- 只改 expire_bookings（排程呼叫的那支）。測試帳號的預約照樣會被處理：
--   有人訂同一個時段（create_booking）、自己再送出預約（expire_user_bookings）、測試直接呼叫 expire_booking。
-- 每月 1 日的 reset_unpaid_counts 不改：一個月才在 00:00 跑一次，碰到測試的機會很小，
-- 而且 E1 的情境就是直接呼叫它來測。
--
-- 跟 005 的版本只差 where 多一行（標了「011」）。

create or replace function public.expire_bookings()
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_id    bigint;
  v_count int := 0;
begin
  for v_id in
    select b.id from public.bookings b
     where b.status = 'pending' and b.expires_at <= now()
       -- 011：跳過測試帳號
       and not exists (select 1 from public.users u where u.id = b.user_id and u.line_user_id like 'test-%')
     order by b.expires_at
       for update of b skip locked
  loop
    perform public.expire_booking(v_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
