-- 024 會員管理的停權、解除停權、提前解除禁約（D4），刪除帳號（A2）（12/21）
--
-- 一、D4：三支後台函式，跟 017 一樣在同一個交易裡：確認是管理者 → 檢查 → 寫入 → 記操作紀錄（E3）。
--   admin_suspend_user    停權，一定要填原因；沒有期限；不能停權管理者（CANNOT_SUSPEND_ADMIN）
--   admin_unsuspend_user  解除停權
--   admin_lift_ban        提前解除禁約：兩種禁約（未付款、取消太多次）都能解除（12/21 使用者決定），
--                         未付款次數歸零、今天取消待付款的次數從這一刻重新算（不然再取消一筆又馬上禁約 3 天）
--   操作紀錄的 action：user.suspend、user.unsuspend、user.lift_ban；target_type 是 user
--   鎖的順序：會員照編號（操作的管理者和對象一起鎖），跟其他函式「會員照編號」一致
--
-- 二、A2：
--   account_open_items          還沒處理完、不能刪帳號的預約和退款（刪除前、滿 30 天清空前都用它檢查）
--   request_account_deletion    申請刪除：沒有沒處理完的項目才可以；登出所有裝置（token_version 加 1），
--                               先存好 LINE 編號的雜湊值（後端算好傳進來，資料庫不知道密鑰）
--   purge_deleted_accounts      每天台灣時間 00:05：申請滿 30 天（照台灣日期）、沒有沒處理完的項目，清空姓名、電話、LINE 資料；
--                               停權或禁約中才留雜湊值，限制都結束的帳號把雜湊值清掉（04 第一章 users、第三章（四））
--   30 天內再登入取消刪除，在後端 completeLogin 做（清掉 deletion_requested_at 和雜湊值）
--
-- 三、is_test 改成「當過測試帳號就一直是」：原本是從 line_user_id 算出來的，刪除帳號清空 LINE 編號後，
--    測試帳號就認不出來，BDD 清不掉、正式排程也會去處理它。改成一般欄位，用觸發器在 LINE 編號是 test- 開頭時設成 true。
--    真人的帳號不會是 test- 開頭，刪除後一樣是 false，正式排程照常處理它們的付款、退款（021 的考量不變）。

-- ═════════════════════════════════════ 三、is_test ═════════════════════════════════════

alter table public.users alter column is_test drop expression;
alter table public.users alter column is_test set default false;
alter table public.users alter column is_test set not null;

create function public.mark_test_user()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(new.line_user_id, '') like 'test-%' then
    new.is_test := true;
  elsif tg_op = 'INSERT' then
    new.is_test := false;
  end if;
  return new;
end;
$$;
create trigger trg_users_mark_test
  before insert or update of line_user_id, is_test on public.users
  for each row execute function public.mark_test_user();

-- ═════════════════════════════════════ 一、D4 ═════════════════════════════════════

-- 提前解除禁約後，「今天取消了幾筆待付款」從這一刻重新算
alter table public.users add column cancels_reset_at timestamptz;

-- 今天自己取消了幾筆待付款（C2 規則 7）。跟 021 的差別：起算點多看 cancels_reset_at（提前解除禁約的時間）
create or replace function public.pending_cancels_today(p_user_id bigint)
returns int
language sql
stable
set search_path = ''
as $$
  select count(*)::int
    from public.bookings b
   where b.user_id = p_user_id
     and b.cancelled_by = 'customer'
     and b.cancelled_at >= greatest(
           date_trunc('day', now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei',
           coalesce((select max(x.confirmed_at) from public.bookings x where x.user_id = p_user_id), '-infinity'::timestamptz),
           coalesce((select u.cancels_reset_at from public.users u where u.id = p_user_id), '-infinity'::timestamptz))
     and not exists (select 1 from public.refunds r where r.booking_id = b.id and r.reason = 'customer_cancel');
$$;

-- 共用：鎖住管理者和對象（照編號），確認操作人是管理者，回傳對象這一列。對象不存在丟 NOT_FOUND
create function public.admin_lock_user(p_admin_id bigint, p_user_id bigint)
returns public.users
language plpgsql
set search_path = ''
as $$
declare
  v_user public.users;
begin
  perform 1 from public.users where id in (p_admin_id, p_user_id) order by id for update;
  perform public.admin_lock(p_admin_id);
  select * into v_user from public.users where id = p_user_id;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  return v_user;
end;
$$;

-- 停權（D4 規則 2）。原因去掉前後空白後不能是空的，最多 200 字
create function public.admin_suspend_user(p_admin_id bigint, p_user_id bigint, p_reason text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_user   public.users;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_reason = '' or char_length(v_reason) > 200 then
    raise exception 'VALIDATION_FAILED' using detail = 'reason';
  end if;
  v_user := public.admin_lock_user(p_admin_id, p_user_id);
  if v_user.deleted_at is not null then raise exception 'NOT_FOUND'; end if;
  if v_user.role = 'admin' then raise exception 'CANNOT_SUSPEND_ADMIN'; end if;
  if v_user.suspended_at is not null then raise exception 'INVALID_STATE'; end if;

  update public.users set suspended_at = now(), suspend_reason = v_reason where id = p_user_id;
  perform public.admin_audit(p_admin_id, 'user.suspend', 'user', p_user_id, null, jsonb_build_object('reason', v_reason));
  return jsonb_build_object('ok', true);
end;
$$;

-- 解除停權（D4 規則 2）
create function public.admin_unsuspend_user(p_admin_id bigint, p_user_id bigint)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_user public.users;
begin
  v_user := public.admin_lock_user(p_admin_id, p_user_id);
  if v_user.suspended_at is null then raise exception 'INVALID_STATE'; end if;

  update public.users set suspended_at = null, suspend_reason = null where id = p_user_id;
  perform public.admin_audit(p_admin_id, 'user.unsuspend', 'user', p_user_id, jsonb_build_object('reason', v_user.suspend_reason), null);
  return jsonb_build_object('ok', true);
end;
$$;

-- 提前解除禁約（D4 規則 4）。兩種禁約都可以；被蓋掉的「取消太多次」禁約（021 replaced_ban_*）一起清掉。
-- banned_until 清空時，008 的觸發器會把 ban_reason 一起清掉
create function public.admin_lift_ban(p_admin_id bigint, p_user_id bigint)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_user   public.users;
  v_unpaid int;
begin
  v_user := public.admin_lock_user(p_admin_id, p_user_id);
  if v_user.banned_until is null or v_user.banned_until <= now() then raise exception 'INVALID_STATE'; end if;
  -- 這個月的次數（unpaid_count 記的可能是上個月的，015）
  v_unpaid := case when v_user.unpaid_month = public.taipei_month(now()) then v_user.unpaid_count else 0 end;

  update public.users
     set banned_until = null, replaced_ban_until = null, replaced_ban_reason = null, unpaid_ban_month = null,
         unpaid_count = 0, cancels_reset_at = now()
   where id = p_user_id;
  perform public.admin_audit(p_admin_id, 'user.lift_ban', 'user', p_user_id,
    jsonb_build_object('banned_until', v_user.banned_until, 'ban_reason', coalesce(v_user.ban_reason, 'unpaid'), 'unpaid_count', v_unpaid),
    jsonb_build_object('unpaid_count', 0));
  return jsonb_build_object('ok', true);
end;
$$;

-- ═════════════════════════════════════ 二、A2 ═════════════════════════════════════

-- 還沒處理完的預約和退款（A2 規則 1、04 第三章（四）「清空前再檢查一次」）。回傳 jsonb 陣列，每筆：
--   booking_id、venue_name、date、start_hour、state
-- state：pending 待付款、payment_confirming 付款確認中、paid 已付款（場次還沒結束）、refund_pending 待退款、
--        refund_processing 退款處理中、refund_confirming 退款確認中、refund_failed 退款失敗
-- 已經過了期限、排程還沒處理的待付款不算（逾時以時間為準）。重複付款等另外的退款沒成功，也算（錢還沒退回去）
create function public.account_open_items(p_user_id bigint)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with item as (
    select b.id, v.name as venue_name, b.date, b.start_hour,
           case
             when b.status = 'pending' and b.expires_at > now() then 'pending'
             when b.status = 'payment_confirming' then 'payment_confirming'
             when b.status = 'refund_pending' then 'refund_pending'
             when b.status = 'paid'
                  and ((b.date + make_interval(hours => b.start_hour + b.hours)) at time zone 'Asia/Taipei') > now() then 'paid'
             else (select 'refund_' || r.status from public.refunds r
                    where r.booking_id = b.id and r.status <> 'succeeded'
                      -- 失敗後重新送出的會有新的一筆：看最新的
                    order by r.id desc limit 1)
           end as state,
           -- 取消中卻還沒有退款記錄（剛好在建立退款的途中）：當成退款處理中
           b.status = 'cancelling' as cancelling
      from public.bookings b
      join public.venues v on v.id = b.venue_id
     where b.user_id = p_user_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'booking_id', id, 'venue_name', venue_name, 'date', date, 'start_hour', start_hour,
           'state', coalesce(state, 'refund_processing')
         ) order by date, start_hour, id), '[]'::jsonb)
    from item
   where state is not null or cancelling;
$$;

-- 申請刪除帳號（A2 規則 1、3）。回傳 { ok: true } 或 { ok: false, code: 'HAS_ACTIVE_ITEMS', items }。
-- 已刪除、已經在申請中丟 NOT_FOUND；管理者不能自己刪（會把後台鎖死，要先改成顧客）丟 FORBIDDEN。
-- 先鎖住會員：送出預約（create_booking）也會先鎖會員再看刪除申請，兩邊不會一邊建預約、一邊申請刪除
create function public.request_account_deletion(p_user_id bigint, p_line_id_hash text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_user  public.users;
  v_items jsonb;
begin
  select * into v_user from public.users where id = p_user_id for update;
  if not found or v_user.deleted_at is not null or v_user.deletion_requested_at is not null then
    raise exception 'NOT_FOUND';
  end if;
  if v_user.role = 'admin' then raise exception 'FORBIDDEN'; end if;

  v_items := public.account_open_items(p_user_id);
  if jsonb_array_length(v_items) > 0 then
    return jsonb_build_object('ok', false, 'code', 'HAS_ACTIVE_ITEMS', 'items', v_items);
  end if;

  update public.users
     set deletion_requested_at = now(), token_version = token_version + 1, line_id_hash = p_line_id_hash
   where id = p_user_id;
  return jsonb_build_object('ok', true, 'deletion_requested_at', now());
end;
$$;

-- 滿 30 天清空個資（A2 規則 4、5）。p_user_id 有值只處理那一位（BDD 用），沒有值處理全部、但跳過測試帳號。
-- 「滿 30 天」照台灣日期：11/06 申請，12/06 那天的排程就清（情境寫的「預定 12/06 刪除」）。
-- 回傳這次清空了幾個帳號
create function public.purge_deleted_accounts(p_user_id bigint default null)
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_id    bigint;
  v_count int := 0;
  v_today date := (now() at time zone 'Asia/Taipei')::date;
begin
  for v_id in
    select id from public.users
     where deleted_at is null and deletion_requested_at is not null
       and (deletion_requested_at at time zone 'Asia/Taipei')::date + 30 <= v_today
       and (case when p_user_id is null then not is_test else id = p_user_id end)
     order by id
       for update skip locked
  loop
    -- 申請後才到的付款通知讓預約變成待退款、退款還沒成功：先不清，每天再看一次（11/13 決定，第 16 題）
    if jsonb_array_length(public.account_open_items(v_id)) > 0 then
      continue;
    end if;
    update public.users
       set line_user_id = null, line_display_name = null, name = null, phone = null, is_line_friend = false,
           deleted_at = now(),
           -- 停權或禁約中才留雜湊值（同一個 LINE 回來還是一樣的限制，A2-Q2）
           line_id_hash = case when suspended_at is not null or banned_until > now() then line_id_hash end
     where id = v_id;
    v_count := v_count + 1;
  end loop;

  -- 停權解除、禁約到期的已刪除帳號：雜湊值不用再留
  update public.users
     set line_id_hash = null
   where deleted_at is not null and line_id_hash is not null
     and suspended_at is null and (banned_until is null or banned_until <= now())
     and (p_user_id is null or id = p_user_id);
  return v_count;
end;
$$;

-- ═════════════════════════════════════ 權限 ═════════════════════════════════════

revoke all on function public.mark_test_user() from public, anon, authenticated;
revoke all on function public.admin_lock_user(bigint, bigint) from public, anon, authenticated;
revoke all on function public.admin_suspend_user(bigint, bigint, text) from public, anon, authenticated;
revoke all on function public.admin_unsuspend_user(bigint, bigint) from public, anon, authenticated;
revoke all on function public.admin_lift_ban(bigint, bigint) from public, anon, authenticated;
revoke all on function public.account_open_items(bigint) from public, anon, authenticated;
revoke all on function public.request_account_deletion(bigint, text) from public, anon, authenticated;
revoke all on function public.purge_deleted_accounts(bigint) from public, anon, authenticated;
grant execute on function public.admin_lock_user(bigint, bigint) to service_role;
grant execute on function public.admin_suspend_user(bigint, bigint, text) to service_role;
grant execute on function public.admin_unsuspend_user(bigint, bigint) to service_role;
grant execute on function public.admin_lift_ban(bigint, bigint) to service_role;
grant execute on function public.account_open_items(bigint) to service_role;
grant execute on function public.request_account_deletion(bigint, text) to service_role;
grant execute on function public.purge_deleted_accounts(bigint) to service_role;

-- ═════════════════════════════════════ 排程 ═════════════════════════════════════
-- 每天台灣時間 00:05（UTC 16:05）清空滿 30 天的帳號。只動資料庫，不經過網站，也不用密鑰
select cron.schedule('purge-deleted-accounts', '5 16 * * *', $$select public.purge_deleted_accounts()$$);
