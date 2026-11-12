-- 005 送出預約與釋放逾時預約的資料庫函式（04 第一章（四），功能 B2、E1）
--
-- 這些操作要「同時檢查、同時寫入」，所以寫成函式、在同一個交易裡做完，
-- 檢查完到寫入之間不會被別人插隊。
--
-- 時間規則（30 天內、開場前 15 分鐘、最多 3 小時）不在這裡檢查：
-- 後端呼叫前已經用 shared/utils/slot.ts 檢查過，規則只寫一份（04 的 11/12 決定）。
--
-- 出錯時用 raise exception 丟出錯誤代碼（04 第三章的 code），後端依代碼決定回哪個 HTTP 狀態：
--   UNAUTHENTICATED   找不到這個使用者，或帳號已申請刪除
--   SUSPENDED         已被停權（detail 放停權原因）
--   BANNED            禁約中（detail 放到期時間）
--   PENDING_LIMIT     待付款已有 2 筆
--   NOT_FOUND         場地不存在或已停用
--   SLOT_NOT_BOOKABLE 不在這個場地的開放時間內
--   SLOT_TAKEN        時段已被保留、預約或暫停開放（detail 放被占走的整點）
--
-- 權限：002 已經把「新建的函式」預設成只有 service_role 能執行，這裡不用再寫。

-- ───────────────────────── 釋放一筆逾時的待付款預約 ─────────────────────────
-- 只處理「待付款而且已經過期」的預約，其他狀態什麼都不做，所以重複呼叫是安全的。
create function public.expire_booking(p_booking_id bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_user_id      bigint;
  v_unpaid_count smallint;
begin
  -- 改成已失效，並記下「這筆有算進未付款次數」（晚到的付款成功時要用來扣回）
  update public.bookings
     set status = 'expired', unpaid_counted = true
   where id = p_booking_id and status = 'pending' and expires_at <= now()
  returning user_id into v_user_id;
  if not found then
    return;
  end if;

  -- 釋放時段
  delete from public.booking_slots where booking_id = p_booking_id;

  -- 未付款次數加 1；到 3 次就禁約 1 個月、次數歸零，並記下是這筆預約造成的（E1）
  update public.users set unpaid_count = unpaid_count + 1
   where id = v_user_id
  returning unpaid_count into v_unpaid_count;

  if v_unpaid_count >= 3 then
    update public.users
       set banned_until = now() + interval '1 month', unpaid_count = 0
     where id = v_user_id;
    update public.bookings set triggered_ban = true where id = p_booking_id;
  end if;
end;
$$;

-- ───────────────────────── 釋放所有逾時的待付款預約（排程每分鐘呼叫） ─────────────────────────
-- 回傳這次釋放了幾筆。skip locked：別的交易正在處理的那幾筆先跳過，下一分鐘再說，排程不會卡住。
create function public.expire_bookings()
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_id    bigint;
  v_count int := 0;
begin
  for v_id in
    select id from public.bookings
     where status = 'pending' and expires_at <= now()
     order by expires_at
       for update skip locked
  loop
    perform public.expire_booking(v_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ───────────────────────── 送出預約 ─────────────────────────
-- 成功：建立待付款預約、鎖住每個小時的時段，回傳 { id, amount, expires_at }。
create function public.create_booking(
  p_user_id    bigint,
  p_venue_id   bigint,
  p_date       date,
  p_start_hour int,
  p_hours      int
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_user       public.users;
  v_venue      public.venues;
  v_pending    int;
  v_booking_id bigint;
  v_expires_at timestamptz;
  v_taken_hour int;
  v_stale_id   bigint;
begin
  -- 1. 想訂的時段如果被「已經過期的待付款」占著，先把它釋放掉。
  --    以時間為準，不等每分鐘的排程，這樣過期那一秒起別人就訂得到。
  for v_stale_id in
    select distinct s.booking_id
      from public.booking_slots s
      join public.bookings b on b.id = s.booking_id
     where s.venue_id = p_venue_id and s.date = p_date
       and s.hour >= p_start_hour and s.hour < p_start_hour + p_hours
       and b.status = 'pending' and b.expires_at <= now()
  loop
    perform public.expire_booking(v_stale_id);
  end loop;

  -- 2. 鎖住這個使用者這一列再檢查。
  --    同一個人同時送出兩筆時，第二筆會在這裡等第一筆做完，「待付款最多 2 筆」才數得準。
  select * into v_user from public.users where id = p_user_id for update;
  if not found or v_user.deleted_at is not null or v_user.deletion_requested_at is not null then
    raise exception 'UNAUTHENTICATED';
  end if;
  if v_user.suspended_at is not null then
    raise exception 'SUSPENDED' using detail = coalesce(v_user.suspend_reason, '');
  end if;
  if v_user.banned_until is not null and v_user.banned_until > now() then
    raise exception 'BANNED' using detail = v_user.banned_until::text;
  end if;

  -- 已經過期、只是排程還沒釋放的不算
  select count(*) into v_pending
    from public.bookings
   where user_id = p_user_id and status = 'pending' and expires_at > now();
  if v_pending >= 2 then
    raise exception 'PENDING_LIMIT';
  end if;

  -- 3. 場地要存在、啟用中，時段要在它的開放時間內
  select * into v_venue from public.venues where id = p_venue_id and is_active;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  if p_hours < 1 or p_hours > 3
     or p_start_hour < v_venue.open_hour
     or p_start_hour + p_hours > v_venue.close_hour then
    raise exception 'SLOT_NOT_BOOKABLE';
  end if;

  -- 4. 建立預約並鎖住時段。價格和金額在這一刻存下來，之後調價不影響這筆預約。
  --    時段表的主鍵是（場地、日期、整點）：只要有一個小時已經被占走，寫入就會失敗，
  --    這個 begin…exception 區塊裡的寫入會整個取消，不會留下沒有時段的預約。
  v_expires_at := now() + interval '15 minutes';
  begin
    insert into public.bookings (user_id, venue_id, date, start_hour, hours, price_per_hour, amount, expires_at)
    values (p_user_id, p_venue_id, p_date, p_start_hour, p_hours,
            v_venue.price_per_hour, v_venue.price_per_hour * p_hours, v_expires_at)
    returning id into v_booking_id;

    insert into public.booking_slots (venue_id, date, hour, booking_id)
    select p_venue_id, p_date, h, v_booking_id
      from generate_series(p_start_hour, p_start_hour + p_hours - 1) as h;
  exception when unique_violation then
    -- 找出最早被占走的那個整點，畫面上說「15:00 剛剛被別人保留了」
    select min(hour) into v_taken_hour
      from public.booking_slots
     where venue_id = p_venue_id and date = p_date
       and hour >= p_start_hour and hour < p_start_hour + p_hours;
    raise exception 'SLOT_TAKEN' using detail = coalesce(v_taken_hour, p_start_hour)::text;
  end;

  return jsonb_build_object(
    'id', v_booking_id,
    'amount', v_venue.price_per_hour * p_hours,
    'expires_at', v_expires_at
  );
end;
$$;
