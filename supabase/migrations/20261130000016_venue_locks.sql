-- 016 後台開工前的前置修正（11/30 決定，見決策紀錄、D1 情境規則 3、4、7）
--
--   ① create_booking 讀場地加 for share：管理者停用場地、改開放時間時，跟顧客送出預約互相等，
--      不會在已停用的場地、關掉的時段建出預約（原本讀場地沒加鎖，兩邊同時發生可能都成功）。
--   ② mark_paid 讓已失效的預約復活前，鎖住場地再看：場地停用了、或時段已經不在場地目前的開放時間內，
--      改為待退款（11/30 決定；原本只看「場次還沒開始、時段沒被占、沒暫停開放」）。
--
-- 兩支都是 create or replace，從最新版複製（create_booking 來自 005、mark_paid 來自 015），只改上面兩處。
-- 鎖的順序（預約、付款流程的函式一致；008 的取消、退款函式是預約 → 付款，另案）：付款 → 預約 → 會員 → 場地 → 收據編號。之後後台改場地的函式也要照這個順序：
-- 先處理（會鎖預約、會員的）逾時，再鎖場地；持有場地鎖之後只讀衝突，不再去鎖預約、會員。
--   ③ create_booking 釋放過期預約前先把它們全部鎖住（照編號），再處理會員（原本可能跟晚到付款互相等，005 就有）。
--   ④ mark_paid 判斷「場次還沒開始」用實際時間 clock_timestamp()，寫回時段後再確認一次。
--   ⑤ create_booking 鎖到場地後、寫完時段後，用實際時間再檢查一次「開場前 15 分鐘截止」。
--   ⑥ create_booking、expire_bookings、expire_user_bookings 一律「先鎖所有要處理的預約，再照會員編號鎖會員」，
--      兩邊同時處理不同的人的過期預約時不會互相等。

-- ───────────────────────── 送出預約 ─────────────────────────
create or replace function public.create_booking(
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
  v_stale_ids  bigint[];
  v_cutoff     timestamptz;
begin
  -- 1. 想訂的時段如果被「已經過期的待付款」占著，先把它釋放掉。
  --    以時間為準，不等每分鐘的排程，這樣過期那一秒起別人就訂得到。
  --    016：先把這些過期預約全部鎖住（照編號順序），再一筆一筆處理。原本邊處理邊鎖，
  --    同一個人兩筆相鄰的過期預約 A、B：這裡處理完 A 已鎖住那個人，再等 B；
  --    B 的晚到付款（mark_paid）已鎖住 B、在等那個人 → 互相等。先鎖預約、再鎖會員就不會。
  --    一次查出、鎖住，記下實際鎖到的清單（v_stale_ids），後面鎖會員、逐筆釋放都只用這份清單：
  --    分好幾次查的話，中間資料可能變（例如付款失敗把付款確認中退回待付款），後面才撈到的那筆
  --    會在已經握著會員鎖之後才去等預約鎖，又變成反過來的順序（第 3 輪審查）
  v_stale_ids := array(
    select b.id
      from public.bookings b
     where b.id in (
             select s.booking_id
               from public.booking_slots s
              where s.venue_id = p_venue_id and s.date = p_date
                and s.hour >= p_start_hour and s.hour < p_start_hour + p_hours
           )
       and b.status = 'pending' and b.expires_at <= now()
     order by b.id
       for update of b
  );
  --    再照會員編號一次鎖住所有會用到的會員：送出的人，和這些過期預約的主人。
  --    跟排程（expire_bookings）同一個做法「先鎖所有預約、再照編號鎖會員」，
  --    兩邊同時處理不同的人的過期預約時，不會一邊握著甲等乙、一邊握著乙等甲
  perform 1 from public.users
   where id = p_user_id
      or id in (select user_id from public.bookings where id = any(v_stale_ids))
   order by id
   for update;
  foreach v_stale_id in array v_stale_ids loop
    perform public.expire_booking(v_stale_id);
  end loop;
  --    這之後才變成過期、又占著這些時段的（極少見）不在清單裡：寫入時段會撞到、回「時段已被保留」，不會互相等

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

  -- 3. 場地要存在、啟用中，時段要在它的開放時間內。
  --    016 起加 for share：多人同時預約不互卡，但管理者停用場地、改開放時間（要 for update）會等這筆寫完，
  --    反過來這筆也會等管理者改完再讀到新的設定，不會在已停用的場地、關掉的時段建出預約。
  select * into v_venue from public.venues where id = p_venue_id and is_active for share;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  if p_hours < 1 or p_hours > 3
     or p_start_hour < v_venue.open_hour
     or p_start_hour + p_hours > v_venue.close_hour then
    raise exception 'SLOT_NOT_BOOKABLE';
  end if;
  -- 016：開場前 15 分鐘截止，用實際時間 clock_timestamp() 再檢查一次。後端送進來前檢查過，
  -- 但等場地鎖（管理者正在改場地）可能等到跨過截止；now() 是交易開始的時間，不能用
  v_cutoff := (p_date + make_interval(hours => p_start_hour)) at time zone 'Asia/Taipei' - interval '15 minutes';
  if clock_timestamp() > v_cutoff then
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
  -- 寫時段也可能等別人的交易（同一格剛被寫、還沒提交），寫完再確認一次沒過截止；
  -- 過了就整筆取消（raise 會讓整個交易回復，剛寫的預約和時段都不會留下）
  if clock_timestamp() > v_cutoff then
    raise exception 'SLOT_NOT_BOOKABLE';
  end if;

  return jsonb_build_object(
    'id', v_booking_id,
    'amount', v_venue.price_per_hour * p_hours,
    'expires_at', v_expires_at
  );
end;
$$;

-- ───────────────────────── 付款成功：入帳、產生收據 ─────────────────────────
create or replace function public.mark_paid(p_trade_no text, p_amount int, p_ecpay_trade_no text, p_payment_type text, p_paid_at timestamptz default null)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_payment      public.payments;
  v_booking      public.bookings;
  v_name         text;
  v_receipt_no   text;
  v_result       text;
  v_starts_at    timestamptz;
  v_slot_free    boolean;
  v_venue        public.venues;
begin
  select * into v_payment from public.payments where merchant_trade_no = p_trade_no for update;
  if not found then
    return jsonb_build_object('result', 'not_found');
  end if;
  if v_payment.status in ('paid', 'refunded') then
    return jsonb_build_object('result', 'already_paid', 'booking_id', v_payment.booking_id, 'receipt_no', v_payment.receipt_no);
  end if;

  select * into v_booking from public.bookings where id = v_payment.booking_id for update;
  -- 先鎖會員、再拿收據編號（next_receipt_no 也會鎖）：逾時處理和扣回次數都要改會員，
  -- 不先鎖的話，同一個人兩筆付款同時入帳會「一邊等會員、一邊等收據編號」互相卡住
  perform 1 from public.users where id = v_booking.user_id for update;

  -- 綠界說收了多少，要跟預約的金額一樣。不一樣代表資料被改過或程式有錯，付款和預約都不動（C1、循序圖 2）
  if p_amount is distinct from v_booking.amount then
    return jsonb_build_object('result', 'amount_mismatch', 'booking_id', v_booking.id);
  end if;

  -- 這筆預約已經有別的付款成功了（顧客開了兩個綠界分頁各付一次）
  if exists (select 1 from public.payments where booking_id = v_booking.id and id <> v_payment.id and status in ('paid', 'refunded')) then
    return jsonb_build_object('result', 'duplicate', 'booking_id', v_booking.id);
  end if;

  -- 009（11/27，Q12）：期限已過、排程還沒改成已失效的待付款，先照逾時處理（記未付款、刪時段），
  -- 再走下面「期限過了才付款」那段。015 起放在金額和重複付款的檢查之後。
  if v_booking.status = 'pending' and v_booking.expires_at <= now() then
    perform public.expire_booking(v_booking.id);
    select * into v_booking from public.bookings where id = v_booking.id;
  end if;

  -- 016（11/30 決定）：已失效的預約要看場地還能不能讓它復活。先鎖住場地（for share）再拿收據編號：
  -- 鎖的順序 付款 → 預約 → 會員 → 場地 → 收據編號。反過來的話，等管理者改場地的這段時間
  -- 會一直握著當天的收據編號，其他場地的付款也跟著等
  if v_booking.status = 'expired' then
    select * into v_venue from public.venues where id = v_booking.venue_id for share;
  end if;

  -- 錢確實收到了：不管預約最後成不成立，這筆付款都是已付款，也都要開收據。
  -- 收據上的姓名在這一刻存下來，之後改名或刪除帳號都不變（A1-Q4）。
  select name into v_name from public.users where id = v_booking.user_id;
  v_receipt_no := public.next_receipt_no('R');
  update public.payments
     set status = 'paid', paid_at = now(), ecpay_trade_no = p_ecpay_trade_no, payment_type = p_payment_type,
         receipt_no = v_receipt_no, receipt_customer_name = v_name
   where id = v_payment.id;

  v_starts_at := (v_booking.date + make_interval(hours => v_booking.start_hour)) at time zone 'Asia/Taipei';

  if v_booking.status = 'payment_confirming' and v_starts_at <= now()
     and (v_payment.returned_at is null or v_payment.returned_at >= v_booking.expires_at) then
    -- 預約因為別筆付款「期限內導回」在確認中，這筆是另開分頁、沒在期限內導回的，開場後才入帳：
    -- 開場後照樣成立只給期限內導回的那筆（決定 ③），這筆照一般「場次已開始的晚到付款」改待退款。
    -- 預約沒有逾時過、沒記未付款次數，不用扣回。待退款沒有時段：刪掉，多小時的預約後面還沒開場的時段才能給別人訂
    delete from public.booking_slots where booking_id = v_booking.id;
    update public.bookings set status = 'refund_pending', paid_at = now() where id = v_booking.id;
    v_result := 'refund_pending';

  elsif v_booking.status in ('pending', 'payment_confirming') then
    -- 一般情況：時段本來就鎖著。付款確認中的（期限內被導回、時段一直保留著），開場後才收到通知也照樣成立（決定 ③）
    update public.bookings set status = 'paid', paid_at = now() where id = v_booking.id;
    v_result := 'paid';

  elsif v_booking.status = 'expired' then
    -- 付款期限過了才付款成功。條件都符合才讓預約成立，否則改為待退款（功能清單第 11、15 題）：
    --   場次還沒開始、時段沒被別人訂走、沒被暫停開放；016 起加上場地還啟用中、時段在目前的開放時間內
    -- 場次開始的那一刻（v_starts_at，上面算好）：台北時間 date 的 start_hour 點
    v_slot_free := false;

    -- 016（11/30 決定）：場地停用了、或這個時段已經不在場地目前的開放時間內，也不讓預約復活（場地上面已經鎖住）。
    -- 「場次還沒開始」用 clock_timestamp()（實際的現在）：now() 是交易開始的時間，
    -- 等鎖等到跨過開場的話，用 now() 會誤判還沒開始
    if v_starts_at > clock_timestamp()
       and v_venue.is_active
       and v_booking.start_hour >= v_venue.open_hour
       and v_booking.start_hour + v_booking.hours <= v_venue.close_hour then
      -- 重新寫入時段。別人的預約和暫停開放都占著同一張時段表，被占走就會撞到主鍵
      begin
        insert into public.booking_slots (venue_id, date, hour, booking_id)
        select v_booking.venue_id, v_booking.date, h, v_booking.id
          from generate_series(v_booking.start_hour, v_booking.start_hour + v_booking.hours - 1) as h;
        v_slot_free := true;
      exception when unique_violation then
        v_slot_free := false;
      end;
      -- 寫時段也可能等別人的交易（同一格剛被別人寫、還沒提交），寫完再確認一次還沒開場；
      -- 已經開場就把剛寫的時段刪掉，照待退款處理
      if v_slot_free and clock_timestamp() >= v_starts_at then
        delete from public.booking_slots where booking_id = v_booking.id;
        v_slot_free := false;
      end if;
    end if;

    if v_slot_free then
      -- 這筆逾時算過未付款次數，既然付了就還給他
      perform public.undo_unpaid_count(v_booking.id);
      update public.bookings set status = 'paid', paid_at = now() where id = v_booking.id;
      v_result := 'paid';
    else
      -- 期限內就付清、只是通知晚到：一樣扣回（決定 ①）。沒有付款時間就照舊不扣
      if p_paid_at is not null and p_paid_at <= v_booking.expires_at then
        perform public.undo_unpaid_count(v_booking.id);
      end if;
      update public.bookings set status = 'refund_pending', paid_at = now() where id = v_booking.id;
      v_result := 'refund_pending';
    end if;

  elsif v_booking.status = 'cancelled' then
    -- 顧客取消待付款之後，綠界才送來付款成功
    update public.bookings set status = 'refund_pending', paid_at = now() where id = v_booking.id;
    v_result := 'refund_pending';

  else
    -- paid、cancelling、refund_pending：不該走到這裡（上面的 duplicate 已經擋掉）。
    -- 丟出錯誤讓整個交易取消，包含剛剛改的付款狀態和收據。
    raise exception 'INVALID_STATE';
  end if;

  return jsonb_build_object('result', v_result, 'booking_id', v_booking.id, 'receipt_no', v_receipt_no);
end;
$$;

-- ───────────────────────── 排程：逾時釋放（每分鐘）、送出預約前先處理自己的 ─────────────────────────
-- 016：原本邊撈邊處理（撈一筆、鎖那個人、再撈下一筆），握著甲等乙的同時，送出預約可能握著乙等甲。
-- 改成跟 create_booking 一樣：先一次鎖住所有要處理的預約（skip locked：別人正在處理的跳過），
-- 再照會員編號鎖住這些預約的主人，最後一筆一筆處理。邏輯跟 011（expire_bookings）、010（expire_user_bookings）一樣。
create or replace function public.expire_bookings()
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_ids   bigint[];
  v_id    bigint;
  v_count int := 0;
begin
  v_ids := array(
    select b.id from public.bookings b
     where b.status = 'pending' and b.expires_at <= now()
       -- 011：跳過測試帳號
       and not exists (select 1 from public.users u where u.id = b.user_id and u.line_user_id like 'test-%')
     order by b.id
       for update of b skip locked
  );
  perform 1 from public.users
   where id in (select user_id from public.bookings where id = any(v_ids))
   order by id
   for update;
  -- 照編號鎖，鎖完照到期時間處理（同一個人跨月的兩筆，先記舊月份的，跟 011 一樣）
  for v_id in select id from public.bookings where id = any(v_ids) order by expires_at, id loop
    perform public.expire_booking(v_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

create or replace function public.expire_user_bookings(p_user_id bigint)
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_ids   bigint[];
  v_id    bigint;
  v_count int := 0;
begin
  v_ids := array(
    select id from public.bookings
     where user_id = p_user_id and status = 'pending' and expires_at <= now()
     order by id
       for update skip locked
  );
  perform 1 from public.users where id = p_user_id for update;
  -- 照編號鎖，鎖完照到期時間處理（同一個人跨月的兩筆，先記舊月份的，跟 011 一樣）
  for v_id in select id from public.bookings where id = any(v_ids) order by expires_at, id loop
    perform public.expire_booking(v_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- 函式內容變了：請 PostgREST 重新讀
notify pgrst, 'reload schema';
