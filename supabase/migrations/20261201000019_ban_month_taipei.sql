-- 019 未付款禁約「一個月後的同一天、同一時間」照台灣時間算（12/01）
--
-- 原本 expire_booking 用 now() + interval '1 month'。資料庫的時區是 UTC，加一個月是照 UTC 的日曆加：
-- 台灣時間 00:00～08:00 之間（UTC 還是前一天）被禁約、兩個月天數又不同時，到期日會差幾天：
-- 3/01 07:59 → 3/29（少 3 天）、1/31 01:20 → 3/01（多 1 天）。
-- 例：台灣 12/01 01:20 被禁約，UTC 是 11/30 17:20，加一個月變 12/30 17:20，也就是台灣 12/31 01:20，應該是 1/1 01:20。
-- 改成先換成台灣時間、加一個月、再換回來。月底沒有同一天時跟原本一樣取那個月最後一天（1/31 → 2/28）。
-- 只有禁約到期日這一行不同，其他照 017 的版本原封不動。取消太多次的 3 天禁約不受影響：台灣沒有日光節約，3 天固定是 72 小時。

create or replace function public.expire_booking(p_booking_id bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_user_id      bigint;
  v_expires_at   timestamptz;
  v_month        text;
  v_user         public.users;
  v_unpaid_count smallint;
begin
  update public.bookings
     set status = 'expired', unpaid_counted = false
   -- 017：用實際時間判斷過期（原本 now()＝交易開始時間）。付款等場地鎖等到跨過期限時，
   -- mark_paid 會照實際時間呼叫這裡，用 now() 的話會判成沒過期、什麼都不做
   where id = p_booking_id and status = 'pending' and expires_at <= clock_timestamp()
  returning user_id, expires_at into v_user_id, v_expires_at;
  if not found then
    return;
  end if;

  delete from public.booking_slots where booking_id = p_booking_id;

  v_month := public.taipei_month(v_expires_at);
  select * into v_user from public.users where id = v_user_id for update;

  if v_month < to_char(date_trunc('month', now() at time zone 'Asia/Taipei') - interval '1 month', 'YYYY-MM')
     or (v_user.unpaid_month is not null and v_user.unpaid_month > v_month) then
    return; -- 舊月份的：只釋放時段
  end if;

  if v_user.unpaid_month = v_month then
    v_unpaid_count := v_user.unpaid_count + 1;
  else
    v_unpaid_count := 1;
  end if;
  update public.users set unpaid_count = v_unpaid_count, unpaid_month = v_month where id = v_user_id;
  update public.bookings set unpaid_counted = true where id = p_booking_id;

  -- 到 3 次：沒在禁約中、或正在「取消太多次」的 3 天禁約中，改成未付款禁約 1 個月（008 的規則不變）
  if v_unpaid_count >= 3
     and (v_user.banned_until is null or v_user.banned_until <= now() or v_user.ban_reason = 'cancel_limit') then
    -- 019：照台灣時間加一個月（原本是 now() 直接加一個月，照 UTC 的日曆算）
    update public.users
       set banned_until = ((now() at time zone 'Asia/Taipei') + interval '1 month') at time zone 'Asia/Taipei', ban_reason = 'unpaid'
     where id = v_user_id;
    update public.bookings set triggered_ban = true where id = p_booking_id;
  end if;
end;
$$;

notify pgrst, 'reload schema';
