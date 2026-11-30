-- 017 後台：操作紀錄的底層、場地設定（D1 規則 1～4、6）、暫停開放（含 Q5 取消）（11/30）
--
-- 每個會改資料的後台動作都是一支資料庫函式，在同一個交易裡：確認是管理者 → 檢查 → 寫入 → 記操作紀錄（E3）。
-- 被擋下的（有衝突、欄位不對）什麼都不寫、也不記（E3-Q1）；寫入和紀錄一起成功或一起取消，不會改了資料卻沒有紀錄。
-- 照片（規則 5 的上傳、刪除、調順序）要先建 Supabase Storage，下一支 migration 再做。
--
-- 權限：跟其他函式一樣是 security invoker，由後端用 service_role 呼叫；每支都明確收回 public、anon、authenticated
-- 的執行權限（不只靠 002 的預設值），函式開頭再確認操作人真的是管理者（後端 requireAdmin 之外的第二道）。
--
-- 鎖的順序（跟 016 一致）：要釋放的過期預約 → 會員（操作人和過期預約的主人，照編號）→ 場地（for update）。
-- 場地鎖住後只讀衝突，不再去鎖預約、會員。送出預約（create_booking）、晚到付款（mark_paid）讀場地是 for share，
-- 會等這裡改完，反過來這裡也會等它們做完，不會在停用的場地、關掉的時段建出預約。
--
-- 「已經有預約」：待付款（還沒過期）、付款確認中、已付款、取消中（還占著時段的），而且場次還沒結束（02、D1-Q1）。
-- 期限過了、排程還沒處理的待付款不算（逾時以時間為準）；暫停開放時會先照逾時處理，把時段讓出來。
--
-- 操作紀錄的 action（04 audit_logs）：
--   venue.create、venue.update_info（名稱、類型、人數、設備、注意事項）、venue.update_price、venue.update_hours、
--   venue.deactivate、venue.activate、closure.create、closure.cancel
-- 一次修改好幾類欄位就記好幾筆，每筆的 before／after 只放那一類改了的欄位（E3：「價格 300 → 350」）。

-- ───────────────────────── 共用：確認操作人是管理者 ─────────────────────────
-- 鎖住操作人這一列（for update）：之後寫操作紀錄的外鍵會用到，也讓同一位管理者的動作一個一個來。
-- 不是管理者、已停權、已刪除就丟 FORBIDDEN。
create function public.admin_lock(p_admin_id bigint)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from public.users
   where id = p_admin_id and role = 'admin' and deleted_at is null and deletion_requested_at is null and suspended_at is null
     for update;
  if not found then
    raise exception 'FORBIDDEN';
  end if;
end;
$$;

-- ───────────────────────── 共用：寫一筆操作紀錄 ─────────────────────────
create function public.admin_audit(p_admin_id bigint, p_action text, p_target_type text, p_target_id bigint, p_before jsonb, p_after jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into public.audit_logs (admin_id, action, target_type, target_id, before, after)
  values (p_admin_id, p_action, p_target_type, p_target_id, p_before, p_after);
$$;

-- ───────────────────────── 共用：某個場地「已經有預約」的清單 ─────────────────────────
-- p_date 有值：只看那天、跟 [p_start, p_end) 重疊的（暫停開放用）；
-- p_open／p_close 有值：只看落在新的開放時間外的（縮短開放時間用）；都沒有：全部（停用用）。
-- 回傳 jsonb 陣列，每筆：booking_id、user_id、date、start_hour、hours、status、expires_at（待付款才有，畫面顯示保留到幾點）。
-- 呼叫前要先鎖住場地。
create function public.venue_booking_conflicts(
  p_venue_id bigint,
  p_date date default null, p_start int default null, p_end int default null,
  p_open int default null, p_close int default null
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'booking_id', b.id, 'user_id', b.user_id, 'date', b.date, 'start_hour', b.start_hour, 'hours', b.hours,
           'status', b.status, 'expires_at', case when b.status = 'pending' then b.expires_at end
         ) order by b.date, b.start_hour, b.id), '[]'::jsonb)
    from public.bookings b
   where b.venue_id = p_venue_id
     and (b.status in ('payment_confirming', 'paid')
          -- 取消中要真的還占著時段才算：晚到付款轉退款的「取消中」本來就沒有時段，不該擋住（第 1 輪審查）
          or (b.status = 'cancelling' and exists (select 1 from public.booking_slots s where s.booking_id = b.id))
          -- 待付款沒過期才算。時間用 now()（這個交易開始的時間），跟「哪些待付款已經過期、要先釋放」同一條線，
          -- 才不會有一筆兩邊都不算、時段卻還占著（第 1 輪審查）
          or (b.status = 'pending' and b.expires_at > now()))
     -- 場次還沒結束（台北時間 date 的 start_hour + hours 點）
     and ((b.date + make_interval(hours => b.start_hour + b.hours)) at time zone 'Asia/Taipei') > now()
     and (p_date is null or (b.date = p_date and b.start_hour < p_end and b.start_hour + b.hours > p_start))
     and (p_open is null or b.start_hour < p_open or b.start_hour + b.hours > p_close);
$$;

-- ───────────────────────── 新增場地（D1 規則 1） ─────────────────────────
-- 價格、開放時間沒填用預設（每小時 300、09:00～21:00，資料表的預設值）；排在最後面。回傳 { ok, id }。
create function public.admin_create_venue(
  p_admin_id bigint, p_name text, p_type text, p_capacity int,
  p_price_per_hour int default null, p_open_hour int default null, p_close_hour int default null,
  p_equipment text default '', p_notes text default ''
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_venue public.venues;
begin
  perform public.admin_lock(p_admin_id);
  if coalesce(btrim(p_name), '') = '' then raise exception 'VALIDATION_FAILED' using detail = 'name'; end if;
  if coalesce(btrim(p_type), '') = '' then raise exception 'VALIDATION_FAILED' using detail = 'type'; end if;
  if p_capacity is null or p_capacity < 1 or p_capacity > 999 then raise exception 'VALIDATION_FAILED' using detail = 'capacity'; end if;
  if p_price_per_hour is not null and (p_price_per_hour < 1 or p_price_per_hour > 100000) then raise exception 'VALIDATION_FAILED' using detail = 'price_per_hour'; end if;
  if coalesce(p_open_hour, 9) < 0 or coalesce(p_close_hour, 21) > 24 or coalesce(p_open_hour, 9) >= coalesce(p_close_hour, 21) then
    raise exception 'VALIDATION_FAILED' using detail = 'hours';
  end if;

  insert into public.venues (name, type, capacity, price_per_hour, open_hour, close_hour, equipment, notes, sort_order)
  values (btrim(p_name), btrim(p_type), p_capacity, coalesce(p_price_per_hour, 300), coalesce(p_open_hour, 9), coalesce(p_close_hour, 21),
          coalesce(p_equipment, ''), coalesce(p_notes, ''),
          -- 排在最後面；測試場地的排序是 900 以上（tests/steps/support/db.ts），不跟著它們排
          (select coalesce(max(sort_order), 0) + 1 from public.venues where sort_order < 900))
  returning * into v_venue;

  perform public.admin_audit(p_admin_id, 'venue.create', 'venue', v_venue.id, null, jsonb_build_object(
    'name', v_venue.name, 'type', v_venue.type, 'capacity', v_venue.capacity, 'price_per_hour', v_venue.price_per_hour,
    'open_hour', v_venue.open_hour, 'close_hour', v_venue.close_hour, 'equipment', v_venue.equipment, 'notes', v_venue.notes));
  return jsonb_build_object('ok', true, 'id', v_venue.id);
end;
$$;

-- ───────────────────────── 修改場地（D1 規則 2～4） ─────────────────────────
-- p_changes 只放要改的欄位：name、type、capacity、equipment、notes、price_per_hour、open_hour、close_hour、is_active。
-- 停用、縮短開放時間時，有「已經有預約」落在範圍外就不改，回 { ok: false, code: 'BOOKING_CONFLICT', conflicts }。
-- 調價只影響之後送出的預約（預約送出時就存了價格，D1 規則 2），這裡不用處理舊預約。
-- 成功回 { ok: true, changed }；什麼都沒變（新值等於舊值）不寫、不記。
create function public.admin_update_venue(p_admin_id bigint, p_venue_id bigint, p_changes jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_old       public.venues;
  v_new       public.venues;
  v_conflicts jsonb;
  v_info_keys text[] := array['name', 'type', 'capacity', 'equipment', 'notes'];
  v_key       text;
  v_before    jsonb := '{}';
  v_after     jsonb := '{}';
  v_changed   boolean := false;
begin
  perform public.admin_lock(p_admin_id);
  select * into v_old from public.venues where id = p_venue_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;

  -- 新值：有給的用新的，沒給的照舊
  v_new := v_old;
  if p_changes ? 'name' then v_new.name := btrim(p_changes->>'name'); end if;
  if p_changes ? 'type' then v_new.type := btrim(p_changes->>'type'); end if;
  if p_changes ? 'capacity' then v_new.capacity := (p_changes->>'capacity')::int; end if;
  if p_changes ? 'equipment' then v_new.equipment := coalesce(p_changes->>'equipment', ''); end if;
  if p_changes ? 'notes' then v_new.notes := coalesce(p_changes->>'notes', ''); end if;
  if p_changes ? 'price_per_hour' then v_new.price_per_hour := (p_changes->>'price_per_hour')::int; end if;
  if p_changes ? 'open_hour' then v_new.open_hour := (p_changes->>'open_hour')::int; end if;
  if p_changes ? 'close_hour' then v_new.close_hour := (p_changes->>'close_hour')::int; end if;
  if p_changes ? 'is_active' then v_new.is_active := (p_changes->>'is_active')::boolean; end if;

  if coalesce(v_new.name, '') = '' then raise exception 'VALIDATION_FAILED' using detail = 'name'; end if;
  if coalesce(v_new.type, '') = '' then raise exception 'VALIDATION_FAILED' using detail = 'type'; end if;
  if v_new.capacity is null or v_new.capacity < 1 or v_new.capacity > 999 then raise exception 'VALIDATION_FAILED' using detail = 'capacity'; end if;
  if v_new.price_per_hour is null or v_new.price_per_hour < 1 or v_new.price_per_hour > 100000 then raise exception 'VALIDATION_FAILED' using detail = 'price_per_hour'; end if;
  if v_new.open_hour is null or v_new.close_hour is null or v_new.open_hour < 0 or v_new.close_hour > 24 or v_new.open_hour >= v_new.close_hour then
    raise exception 'VALIDATION_FAILED' using detail = 'hours';
  end if;
  if v_new.is_active is null then raise exception 'VALIDATION_FAILED' using detail = 'is_active'; end if;

  -- 停用：場地上還有預約就不能停用；縮短開放時間：有預約落在新的開放時間外就不能改（D1-Q1）
  if v_old.is_active and not v_new.is_active then
    v_conflicts := public.venue_booking_conflicts(p_venue_id);
  elsif v_new.is_active and (v_new.open_hour > v_old.open_hour or v_new.close_hour < v_old.close_hour) then
    v_conflicts := public.venue_booking_conflicts(p_venue_id, p_open => v_new.open_hour, p_close => v_new.close_hour);
  end if;
  if v_conflicts is not null and jsonb_array_length(v_conflicts) > 0 then
    return jsonb_build_object('ok', false, 'code', 'BOOKING_CONFLICT', 'conflicts', v_conflicts);
  end if;

  -- 場地資訊：只記改了的欄位
  foreach v_key in array v_info_keys loop
    if (to_jsonb(v_old)->v_key) is distinct from (to_jsonb(v_new)->v_key) then
      v_before := v_before || jsonb_build_object(v_key, to_jsonb(v_old)->v_key);
      v_after := v_after || jsonb_build_object(v_key, to_jsonb(v_new)->v_key);
    end if;
  end loop;
  if v_before <> '{}'::jsonb then
    perform public.admin_audit(p_admin_id, 'venue.update_info', 'venue', p_venue_id, v_before, v_after);
    v_changed := true;
  end if;
  if v_new.price_per_hour <> v_old.price_per_hour then
    perform public.admin_audit(p_admin_id, 'venue.update_price', 'venue', p_venue_id,
      jsonb_build_object('price_per_hour', v_old.price_per_hour), jsonb_build_object('price_per_hour', v_new.price_per_hour));
    v_changed := true;
  end if;
  if v_new.open_hour <> v_old.open_hour or v_new.close_hour <> v_old.close_hour then
    -- 只放改了的那一邊（只改關門就不記「開門 09:00 → 09:00」）
    perform public.admin_audit(p_admin_id, 'venue.update_hours', 'venue', p_venue_id,
      jsonb_strip_nulls(jsonb_build_object(
        'open_hour', case when v_new.open_hour <> v_old.open_hour then v_old.open_hour end,
        'close_hour', case when v_new.close_hour <> v_old.close_hour then v_old.close_hour end)),
      jsonb_strip_nulls(jsonb_build_object(
        'open_hour', case when v_new.open_hour <> v_old.open_hour then v_new.open_hour end,
        'close_hour', case when v_new.close_hour <> v_old.close_hour then v_new.close_hour end)));
    v_changed := true;
  end if;
  if v_new.is_active <> v_old.is_active then
    perform public.admin_audit(p_admin_id, case when v_new.is_active then 'venue.activate' else 'venue.deactivate' end, 'venue', p_venue_id,
      jsonb_build_object('is_active', v_old.is_active), jsonb_build_object('is_active', v_new.is_active));
    v_changed := true;
  end if;

  if v_changed then
    update public.venues
       set name = v_new.name, type = v_new.type, capacity = v_new.capacity, equipment = v_new.equipment, notes = v_new.notes,
           price_per_hour = v_new.price_per_hour, open_hour = v_new.open_hour, close_hour = v_new.close_hour,
           is_active = v_new.is_active, updated_at = now()
     where id = p_venue_id;
  end if;
  return jsonb_build_object('ok', true, 'changed', v_changed);
end;
$$;

-- ───────────────────────── 新增暫停開放（D1 規則 6） ─────────────────────────
-- 原因必填（只有後台看得到）；時段要在場地的開放時間內、開始時間還沒到（跟「只能取消還沒開始的」同一條線：
-- 已經開始的時段顧客本來就訂不到，設了也只會扭曲當天的使用率；第 1 輪審查）。
-- 範圍內有「已經有預約」就不設，回 { ok: false, code: 'BOOKING_CONFLICT', conflicts }（保留中的附 expires_at，D1-Q3）。
-- 期限過了、排程還沒處理的待付款不算衝突：確定沒有衝突之後才照逾時處理（記未付款次數、讓出時段），
-- 不然被擋下的操作也會讓顧客多一次未付款、甚至被禁約（第 1 輪審查）。
-- 跟已經有的暫停開放重疊：丟 CLOSURE_OVERLAP。時段剛好被別人的交易占著（極少見）：丟 SLOT_BUSY，請管理者再試一次。
-- 成功回 { ok: true, id }。
create function public.admin_create_closure(p_admin_id bigint, p_venue_id bigint, p_date date, p_start_hour int, p_end_hour int, p_reason text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_venue     public.venues;
  v_stale_ids bigint[];
  v_stale_id  bigint;
  v_conflicts jsonb;
  v_id        bigint;
begin
  if coalesce(btrim(p_reason), '') = '' then raise exception 'VALIDATION_FAILED' using detail = 'reason'; end if;
  if p_date is null or p_start_hour is null or p_end_hour is null or p_start_hour < 0 or p_end_hour > 24 or p_start_hour >= p_end_hour then
    raise exception 'VALIDATION_FAILED' using detail = 'hours';
  end if;
  if ((p_date + make_interval(hours => p_start_hour)) at time zone 'Asia/Taipei') <= now() then
    raise exception 'VALIDATION_FAILED' using detail = 'past';
  end if;

  -- 1. 範圍內期限過了的待付款：先一次鎖住（照編號），記下清單（跟 create_booking 同一個做法）
  v_stale_ids := array(
    select b.id from public.bookings b
     where b.id in (select s.booking_id from public.booking_slots s
                     where s.venue_id = p_venue_id and s.date = p_date and s.hour >= p_start_hour and s.hour < p_end_hour)
       and b.status = 'pending' and b.expires_at <= now()
     order by b.id
       for update of b
  );
  -- 2. 操作人和這些預約的主人，照編號一次鎖住；再確認操作人是管理者
  perform 1 from public.users
   where id = p_admin_id or id in (select user_id from public.bookings where id = any(v_stale_ids))
   order by id
     for update;
  perform public.admin_lock(p_admin_id);

  -- 3. 鎖住場地，查衝突（只讀）
  select * into v_venue from public.venues where id = p_venue_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_start_hour < v_venue.open_hour or p_end_hour > v_venue.close_hour then
    raise exception 'VALIDATION_FAILED' using detail = 'hours';
  end if;
  -- 等場地鎖可能等到跨過開始時間：鎖到之後用實際時間再檢查一次（第 2 輪審查）
  if ((p_date + make_interval(hours => p_start_hour)) at time zone 'Asia/Taipei') <= clock_timestamp() then
    raise exception 'VALIDATION_FAILED' using detail = 'past';
  end if;
  v_conflicts := public.venue_booking_conflicts(p_venue_id, p_date, p_start_hour, p_end_hour);
  if jsonb_array_length(v_conflicts) > 0 then
    return jsonb_build_object('ok', false, 'code', 'BOOKING_CONFLICT', 'conflicts', v_conflicts);
  end if;
  -- 範圍內還有預約占著時段、卻不在一開始鎖住的過期清單裡（例如掃描之後付款失敗才退回待付款、
  -- 又剛好過期）：這時別人的交易可能正在釋放它，寫入時段會反過來等對方 → 直接請管理者再試一次（第 2 輪審查）
  if exists (select 1 from public.booking_slots s
              where s.venue_id = p_venue_id and s.date = p_date and s.hour >= p_start_hour and s.hour < p_end_hour
                and s.booking_id is not null and not (s.booking_id = any(v_stale_ids))) then
    raise exception 'SLOT_BUSY';
  end if;

  -- 4. 確定要設了，才把過期的待付款照逾時處理、讓出時段
  foreach v_stale_id in array v_stale_ids loop
    perform public.expire_booking(v_stale_id);
  end loop;

  -- 5. 寫入暫停開放和每小時的時段
  begin
    insert into public.venue_closures (venue_id, date, start_hour, end_hour, reason, created_by)
    values (p_venue_id, p_date, p_start_hour, p_end_hour, btrim(p_reason), p_admin_id)
    returning id into v_id;
    insert into public.booking_slots (venue_id, date, hour, closure_id)
    select p_venue_id, p_date, h, v_id from generate_series(p_start_hour, p_end_hour - 1) as h;
  exception when unique_violation then
    if exists (select 1 from public.booking_slots
                where venue_id = p_venue_id and date = p_date and hour >= p_start_hour and hour < p_end_hour and closure_id is not null) then
      raise exception 'CLOSURE_OVERLAP';
    end if;
    raise exception 'SLOT_BUSY';
  end;

  perform public.admin_audit(p_admin_id, 'closure.create', 'closure', v_id, null, jsonb_build_object(
    'venue_id', p_venue_id, 'venue_name', v_venue.name, 'date', p_date, 'start_hour', p_start_hour, 'end_hour', p_end_hour, 'reason', btrim(p_reason)));
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

-- ───────────────────────── 取消暫停開放（Q5，11/27） ─────────────────────────
-- 只能取消還沒開始的；取消後時段馬上重新開放（時段表的列跟著刪掉，外鍵 on delete cascade）。
-- 已經開始（或過去）的丟 CLOSURE_STARTED：已經影響過顧客，要留著當紀錄。成功回 { ok: true }。
create function public.admin_cancel_closure(p_admin_id bigint, p_closure_id bigint)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_closure public.venue_closures;
  v_venue   public.venues;
begin
  perform public.admin_lock(p_admin_id);
  select * into v_closure from public.venue_closures where id = p_closure_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  -- 先鎖場地再鎖這筆暫停開放（跟新增時的順序一樣）
  select * into v_venue from public.venues where id = v_closure.venue_id for update;
  select * into v_closure from public.venue_closures where id = p_closure_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if ((v_closure.date + make_interval(hours => v_closure.start_hour)) at time zone 'Asia/Taipei') <= clock_timestamp() then
    raise exception 'CLOSURE_STARTED';
  end if;

  delete from public.venue_closures where id = p_closure_id;
  perform public.admin_audit(p_admin_id, 'closure.cancel', 'closure', p_closure_id, jsonb_build_object(
    'venue_id', v_closure.venue_id, 'venue_name', v_venue.name, 'date', v_closure.date,
    'start_hour', v_closure.start_hour, 'end_hour', v_closure.end_hour, 'reason', v_closure.reason), null);
  return jsonb_build_object('ok', true);
end;
$$;

-- ───────────────────────── 付款、導回也先鎖場地（第 1 輪審查） ─────────────────────────
-- 付款在保留期限前開始、等到期限後才提交時，原本走「一般付款」不拿場地鎖：管理者這邊用實際時間判斷它已經過期、
-- 不算衝突，就停用了場地或縮短開放時間，付款接著提交成已付款，預約成立在停用的場地上。
-- 改成 mark_paid、mark_payment_returned 都先鎖場地（for share），鎖到後用實際時間 clock_timestamp() 判斷期限；
-- expire_booking 也改用實際時間（mark_paid 照實際時間判定過期後要呼叫它）。
-- 三支都是從最新版複製：expire_booking、mark_payment_returned 來自 015，mark_paid 來自 016。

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
    update public.users set banned_until = now() + interval '1 month', ban_reason = 'unpaid' where id = v_user_id;
    update public.bookings set triggered_ban = true where id = p_booking_id;
  end if;
end;
$$;

create or replace function public.mark_payment_returned(p_trade_no text)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_payment public.payments;
  v_booking public.bookings;
  v_now     timestamptz;
begin
  select * into v_payment from public.payments where merchant_trade_no = p_trade_no for update;
  if not found then
    return null;
  end if;
  -- 通知已經先到了（已付款或失敗）就不用做任何事
  if v_payment.status = 'pending' then
    select * into v_booking from public.bookings where id = v_payment.booking_id for update;
    -- 017：鎖住會員、場地（for share）再判斷期限，跟 mark_paid 一樣（付款 → 預約 → 會員 → 場地）。
    -- 導回在期限前開始、等鎖等到期限後時，管理者可能已經把它當成過期的待付款、停用了場地，
    -- 用實際時間判斷才不會把它改成付款確認中（之後付款就會在停用的場地上成立）
    perform 1 from public.users where id = v_booking.user_id for update;
    perform 1 from public.venues where id = v_booking.venue_id for share;
    v_now := clock_timestamp();
    update public.payments set returned_at = coalesce(returned_at, v_now) where id = v_payment.id;
    if v_booking.status = 'pending' and v_booking.expires_at <= v_now then
      perform public.expire_booking(v_booking.id);
    elsif v_booking.status = 'pending' then
      update public.bookings set status = 'payment_confirming' where id = v_booking.id;
    end if;
  end if;
  return v_payment.booking_id;
end;
$$;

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

  -- 017：一律先鎖住場地（for share）再判斷期限。管理者停用場地、縮短開放時間（for update）時會等這筆，
  -- 這筆也會等管理者改完；鎖到之後用實際時間 clock_timestamp() 判斷有沒有過期：
  -- 付款在期限前開始、等鎖等到期限後，管理者可能已經把它當成過期的待付款、停用了場地，
  -- 這時要照逾時處理、走下面「已失效」那段（會看場地還啟用中、時段還在開放時間內），不能直接成立。
  -- 鎖的順序：付款 → 預約 → 會員 → 場地 → 收據編號
  select * into v_venue from public.venues where id = v_booking.venue_id for share;

  -- 009（11/27，Q12）：期限已過、排程還沒改成已失效的待付款，先照逾時處理（記未付款、刪時段），
  -- 再走下面「期限過了才付款」那段。015 起放在金額和重複付款的檢查之後；017 起用實際時間判斷
  if v_booking.status = 'pending' and v_booking.expires_at <= clock_timestamp() then
    perform public.expire_booking(v_booking.id);
    select * into v_booking from public.bookings where id = v_booking.id;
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

-- ───────────────────────── 權限 ─────────────────────────
-- 明確收回、只給後端（不只靠 002 的預設值：哪天換了執行 migration 的角色，預設值就不一定套得上）
revoke all on function public.admin_lock(bigint) from public, anon, authenticated;
revoke all on function public.admin_audit(bigint, text, text, bigint, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.venue_booking_conflicts(bigint, date, int, int, int, int) from public, anon, authenticated;
revoke all on function public.admin_create_venue(bigint, text, text, int, int, int, int, text, text) from public, anon, authenticated;
revoke all on function public.admin_update_venue(bigint, bigint, jsonb) from public, anon, authenticated;
revoke all on function public.admin_create_closure(bigint, bigint, date, int, int, text) from public, anon, authenticated;
revoke all on function public.admin_cancel_closure(bigint, bigint) from public, anon, authenticated;
grant execute on function public.admin_lock(bigint) to service_role;
grant execute on function public.admin_audit(bigint, text, text, bigint, jsonb, jsonb) to service_role;
grant execute on function public.venue_booking_conflicts(bigint, date, int, int, int, int) to service_role;
grant execute on function public.admin_create_venue(bigint, text, text, int, int, int, int, text, text) to service_role;
grant execute on function public.admin_update_venue(bigint, bigint, jsonb) to service_role;
grant execute on function public.admin_create_closure(bigint, bigint, date, int, int, text) to service_role;
grant execute on function public.admin_cancel_closure(bigint, bigint) to service_role;

notify pgrst, 'reload schema';
