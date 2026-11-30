-- 015 付款三項例外情況（11/30 決定，見決策紀錄）
--
--   ① 付款確認中第 3 次查詢：「次數加 1」和「改成已失效」放進同一支函式 finish_confirming_query（新增）。
--      原本 server/utils/scheduled.ts 分兩次寫，中間出錯時次數已經是 3、排程再也挑不到，預約一直卡在付款確認中。
--      同一筆預約還有別筆「期限內導回、待確認、沒查滿 3 次」的付款時，只加次數、不收尾（顧客開兩個分頁各付一次）。
--      期限過了才導回的付款不當付款確認中查，開場後才入帳的也不套「開場後照樣成立」（mark_paid）。
--      mark_payment_failed 用同一個判斷：還有別筆在等確認，就不把預約退回待付款。
--   ② 未付款次數記在哪個月：users 加 unpaid_month，次數一律算進付款期限（expires_at）的台北月份。
--      原本每月 1 日歸零和逾時處理誰先跑沒有保證（網站送出預約時也會處理逾時），月底第 3 次會漏掉禁約、或算到新月份。
--      reset_unpaid_counts 只整理「舊月份、而且沒有上個月還沒處理的待付款」的人，不再決定對錯。
--   ③ 期限過了才被導回（mark_payment_returned）：先照逾時處理、不進付款確認中，照樣記導回時間，
--      交給 11/30 做好的「預約先失效、才被導回」流程（排程第 20、40 分鐘查、結果頁顯示付款結果確認中）。
--      原本會進付款確認中：躲掉一次未付款次數；開場前 15 分鐘送出的，通知到時還會跳過「場次已開始」直接成立。
--   另外（同一次決定）：
--   * mark_paid 先比對金額、檢查重複付款，再處理逾時（原本金額不符時逾時、計次、禁約還是會寫進去，跟循序圖不符）
--   * mark_paid 多一個參數 p_paid_at（綠界回傳的實際付款時間）：期限內就付清、最後變成待退款的，也扣回這次的未付款次數
--   * 跨月：顧客已經有更新月份的紀錄，或逾時早於上個月，只釋放時段、不算次數、不追溯禁約（決定 ④）
--
-- 001～014 已經套到正式資料庫，不能回頭改，所以照舊用 create or replace 換掉同名函式。
-- mark_paid 的參數變了（多 p_paid_at），先 drop 舊的 4 個參數版本，不然 PostgREST 用名稱呼叫時會有兩個版本可選。

-- ───────────────────────── 套用前檢查：舊版留下的付款確認中 ─────────────────────────
-- 舊版的 mark_payment_returned 沒看期限，期限過了才導回的付款也會把預約改成付款確認中。
-- 015 起排程只把「期限內導回」的付款當付款確認中查，這種預約就沒有人收尾，會一直鎖著時段。
-- 有的話整支 migration 停下、什麼都不改，先人工處理（看綠界有沒有收到錢）再套用。
do $$
begin
  if exists (
    select 1 from public.bookings b
     where b.status = 'payment_confirming'
       and not exists (
         select 1 from public.payments p
          where p.booking_id = b.id and p.status = 'pending' and p.returned_at is not null
            and p.returned_at < b.expires_at and p.query_count < 3
       )
  ) then
    raise exception 'LEGACY_CONFIRMING: 有付款確認中的預約沒有期限內導回、還在等確認的付款，請先人工處理再套 015';
  end if;
end $$;

-- ───────────────────────── 未付款次數屬於哪個月 ─────────────────────────
-- unpaid_count 是 unpaid_month 那個月（台北時間，'YYYY-MM'）的次數。不是這個月的，對現在來說就是 0 次
-- （後台顯示時換算，見 shared/utils/unpaid.ts）。還沒有過未付款紀錄的是 null。
alter table public.users add column unpaid_month text
  constraint chk_users_unpaid_month check (unpaid_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
comment on column public.users.unpaid_month is 'unpaid_count 屬於哪個月（台北時間 YYYY-MM）；不是這個月就當 0 次（015）';

-- 既有的次數都是這個月累計的（每月 1 日排程會把上個月的歸零）
update public.users set unpaid_month = to_char(now() at time zone 'Asia/Taipei', 'YYYY-MM') where unpaid_count <> 0;

-- 某個時間點在台北是哪個月
create function public.taipei_month(p_at timestamptz)
returns text
language sql
stable
set search_path = ''
as $$ select to_char(p_at at time zone 'Asia/Taipei', 'YYYY-MM') $$;

-- ───────────────────────── 釋放一筆逾時的待付款預約 ─────────────────────────
-- 跟 008 的差別：次數算進 expires_at 的月份
--   - 跟 unpaid_month 同一個月 → 加 1
--   - 比 unpaid_month 新（或還沒有紀錄）→ 換成這個月、從 1 開始
--   - 比 unpaid_month 舊，或早於上個月 → 只釋放時段，不算次數、不禁約（決定 ④：不追溯）
-- 已知限制：月底最後一刻和 1 日 00:00 都可能有預約到期（月底 23:45 送出的，1 日 00:00 到期）。
-- 同一人兩筆在月初前後幾分鐘內交錯處理、新月份那筆先記到時，上個月那筆只釋放時段、不算次數，
-- 可能漏掉上個月的第 3 次禁約。需要月初兩筆交錯才會發生，記在目前進度的已知問題，11/30 決定先不修。
-- （試過「先處理同一人更早到期的」，會跟 create_booking、排程互相等鎖，所以不做）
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
   where id = p_booking_id and status = 'pending' and expires_at <= now()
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

-- ───────────────────────── 扣回一筆逾時記下的未付款次數 ─────────────────────────
-- 晚到的付款用：預約成立、或期限內付清卻變成待退款（決定 ①）。呼叫前要先鎖住這筆預約和這位會員。
-- 次數只扣這筆記進去的那個月（unpaid_month 跟這筆的逾時月份一樣才減 1）。
-- 解除禁約要三個條件：
--   * 是這筆造成的禁約（triggered_ban），而且現在的禁約原因還是未付款
--   * 扣回後「那個月」少於 3 次：取 unpaid_count（同一個月才算）和「這個人那個月還算著的逾時筆數」比較大的那個。
--     月初歸零後 unpaid_count 已經是 0，只看它會誤解禁；禁約期間又逾時一筆的人，扣回後還是 3 次，不解除
--   * 之後沒有別筆造成更新的禁約（不然解掉的是別筆的禁約）
create function public.undo_unpaid_count(p_booking_id bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_booking public.bookings;
  v_month   text;
  v_counter smallint;
  v_rows    int;
begin
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found or not v_booking.unpaid_counted then
    return;
  end if;
  v_month := public.taipei_month(v_booking.expires_at);
  update public.bookings set unpaid_counted = false where id = p_booking_id;

  update public.users set unpaid_count = greatest(unpaid_count - 1, 0)
   where id = v_booking.user_id and unpaid_month = v_month
  returning unpaid_count into v_counter;
  if not found then
    v_counter := 0;
  end if;

  if v_booking.triggered_ban then
    select count(*) into v_rows from public.bookings
     where user_id = v_booking.user_id and unpaid_counted and public.taipei_month(expires_at) = v_month;
    if greatest(v_counter, v_rows) < 3
       and not exists (
         select 1 from public.bookings
          where user_id = v_booking.user_id and triggered_ban
            and (expires_at, id) > (v_booking.expires_at, p_booking_id) -- 期限一樣時用編號分先後
       ) then
      -- 原因是空的：008 加 ban_reason 之前的舊禁約，都是未付款造成的
      update public.users set banned_until = null
       where id = v_booking.user_id and (ban_reason is null or ban_reason = 'unpaid');
    end if;
    update public.bookings set triggered_ban = false where id = p_booking_id;
  end if;
end;
$$;

-- ───────────────────────── 每月 1 日未付款次數歸零 ─────────────────────────
-- 次數本來就看 unpaid_month，不是這個月的就當 0 次；這支只是把舊月份的數字清成 0，讓資料好讀。
-- 還有「上個月到期、還沒處理」的待付款的人先不動，等那筆處理完（expire_booking 會算進上個月）；
-- 更早到期的本來就只釋放、不算次數，不用等。
-- 正式排程每天台灣 00:00 跑、日期是 1 日才呼叫（013），不用改。
create or replace function public.reset_unpaid_counts()
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_count       int;
  v_month       text := public.taipei_month(now());
  v_month_start timestamptz := date_trunc('month', now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei';
  v_prev_start  timestamptz := (date_trunc('month', now() at time zone 'Asia/Taipei') - interval '1 month') at time zone 'Asia/Taipei';
begin
  update public.users u set unpaid_count = 0
   where u.unpaid_count <> 0
     and (u.unpaid_month is null or u.unpaid_month < v_month)
     and not exists (
       select 1 from public.bookings b
        where b.user_id = u.id and b.status = 'pending' and b.expires_at >= v_prev_start and b.expires_at < v_month_start
     );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ───────────────────────── 顧客付完款被導回 ─────────────────────────
-- 跟 006 的差別：預約是待付款、但付款期限已經過了 → 先照逾時處理（記次數、刪時段），不改成付款確認中。
-- 導回時間照樣記下，排程從付款建立起第 20、40 分鐘去查；查到已付款交給 mark_paid 的晚到付款規則。
-- 先鎖付款、再鎖預約，跟 mark_paid 同一個順序。
create or replace function public.mark_payment_returned(p_trade_no text)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_payment public.payments;
  v_booking public.bookings;
begin
  select * into v_payment from public.payments where merchant_trade_no = p_trade_no for update;
  if not found then
    return null;
  end if;
  -- 通知已經先到了（已付款或失敗）就不用做任何事
  if v_payment.status = 'pending' then
    select * into v_booking from public.bookings where id = v_payment.booking_id for update;
    update public.payments set returned_at = coalesce(returned_at, now()) where id = v_payment.id;
    if v_booking.status = 'pending' and v_booking.expires_at <= now() then
      perform public.expire_booking(v_booking.id);
    elsif v_booking.status = 'pending' then
      update public.bookings set status = 'payment_confirming' where id = v_booking.id;
    end if;
  end if;
  return v_payment.booking_id;
end;
$$;

-- ───────────────────────── 付款失敗 ─────────────────────────
-- 跟 006 的差別：同一筆預約還有別筆「期限內導回、待確認、沒查滿 3 次」的付款，預約維持付款確認中，
-- 不然另一筆可能已經付成功、只是通知還沒到，退回待付款會讓它失去時段。
-- 先鎖付款、再鎖預約，鎖到預約之後才改付款、看別筆：兩筆同時失敗時第二筆會等第一筆寫完，
-- 看得到第一筆已經失敗，才會把預約退回待付款（不鎖的話兩邊都以為對方還在等，預約卡住）。
-- 期限過了才導回的付款不算（它不能延長保留，見 mark_payment_returned）。
-- 「期限內導回」＝ returned_at < expires_at，跟 mark_payment_returned 的「expires_at <= now() 就先逾時」同一條線：
-- 剛好在期限那一刻導回的算逾期。排程（server/utils/scheduled.ts）、finish_confirming_query 也用同一個判斷。
create or replace function public.mark_payment_failed(p_trade_no text, p_ecpay_trade_no text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_payment public.payments;
  v_booking public.bookings;
begin
  select * into v_payment from public.payments where merchant_trade_no = p_trade_no for update;
  if not found or v_payment.status <> 'pending' then
    return; -- 找不到，或已經處理過（綠界重送）
  end if;
  select * into v_booking from public.bookings where id = v_payment.booking_id for update;
  update public.payments set status = 'failed', ecpay_trade_no = p_ecpay_trade_no where id = v_payment.id;
  -- 如果預約因為這筆付款進了「付款確認中」，退回待付款；已經過期的話，逾時排程會接手釋放
  if v_booking.status = 'payment_confirming' and not exists (
    select 1 from public.payments p
     where p.booking_id = v_booking.id and p.id <> v_payment.id
       and p.status = 'pending' and p.returned_at is not null and p.returned_at < v_booking.expires_at
       and p.query_count < 3
  ) then
    update public.bookings set status = 'pending' where id = v_booking.id;
  end if;
end;
$$;

-- ───────────────────────── 付款確認中：記一次查詢、最後一次還沒付就收尾 ─────────────────────────
-- 排程查綠界、還沒付款時呼叫（server/utils/scheduled.ts）。p_query_count 是這次查詢前的次數，
-- 只在次數還是這個值時才加（兩次排程重疊也只加一次）。回傳 { counted, expired }。
-- 第 3 次（CONFIRMING_QUERY_MINUTES 的長度）還沒付：同一個交易裡改成已失效、刪時段，不算未付款次數
-- （expire_confirming_booking，010）。同一筆預約還有別筆「期限內導回」的在等確認，只加次數、不收尾。
-- 先鎖付款、再鎖預約，兩筆同時查完時第二筆看得到第一筆的次數。p_query_count 只收 0～2。
-- 只處理「期限內導回」的那筆（returned_at < expires_at）：同一預約另開分頁、期限過了才導回的付款，
-- 不能延長保留，排程照「預約已失效」的時程查它（付款建立後第 20、40 分鐘），不在這裡用掉付款確認中的 3 次。
create function public.finish_confirming_query(p_payment_id bigint, p_query_count int)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_payment public.payments;
  v_booking public.bookings;
  v_expired boolean := false;
begin
  if p_query_count is null or p_query_count not between 0 and 2 then
    return jsonb_build_object('counted', false, 'expired', false);
  end if;
  select * into v_payment from public.payments where id = p_payment_id for update;
  if not found or v_payment.status <> 'pending' or v_payment.returned_at is null or v_payment.query_count <> p_query_count then
    return jsonb_build_object('counted', false, 'expired', false);
  end if;
  select * into v_booking from public.bookings where id = v_payment.booking_id for update;
  if v_booking.status <> 'payment_confirming' or v_payment.returned_at >= v_booking.expires_at then
    return jsonb_build_object('counted', false, 'expired', false);
  end if;

  update public.payments set query_count = query_count + 1 where id = v_payment.id;

  if p_query_count + 1 >= 3 and not exists (
    select 1 from public.payments p
     where p.booking_id = v_booking.id and p.id <> v_payment.id
       and p.status = 'pending' and p.returned_at is not null and p.returned_at < v_booking.expires_at
       and p.query_count < 3
  ) then
    v_expired := public.expire_confirming_booking(v_booking.id);
  end if;
  return jsonb_build_object('counted', true, 'expired', v_expired);
end;
$$;

-- ───────────────────────── 付款成功：入帳、產生收據 ─────────────────────────
-- 跟 009 的差別：
--   * 多一個參數 p_paid_at：綠界回傳的實際付款時間（PaymentDate，台北時間）；舊的呼叫方式不帶就是 null
--   * 先比對金額、檢查重複付款，再處理「期限過了、排程還沒改成已失效」的待付款（009 那 4 行往下搬）
--   * 期限過了才付款、變成待退款的：實際付款時間在期限內，扣回這次的未付款次數、解除這筆造成的禁約（決定 ①）
--   * 扣回改用 undo_unpaid_count（同一個月才減 1，看 unpaid_month）
-- 回傳的 result 一樣是：paid、already_paid、refund_pending、amount_mismatch、duplicate、not_found（說明見 006）
drop function public.mark_paid(text, int, text, text);

create function public.mark_paid(p_trade_no text, p_amount int, p_ecpay_trade_no text, p_payment_type text, p_paid_at timestamptz default null)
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
    -- 付款期限過了才付款成功。三個條件都符合才讓預約成立，否則改為待退款（功能清單第 11、15 題）：
    --   場次還沒開始、時段沒被別人訂走、沒被暫停開放
    -- 場次開始的那一刻（v_starts_at，上面算好）：台北時間 date 的 start_hour 點
    v_slot_free := false;

    if v_starts_at > now() then
      -- 重新寫入時段。別人的預約和暫停開放都占著同一張時段表，被占走就會撞到主鍵
      begin
        insert into public.booking_slots (venue_id, date, hour, booking_id)
        select v_booking.venue_id, v_booking.date, h, v_booking.id
          from generate_series(v_booking.start_hour, v_booking.start_hour + v_booking.hours - 1) as h;
        v_slot_free := true;
      exception when unique_violation then
        v_slot_free := false;
      end;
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

-- 加了欄位、mark_paid 換了參數：請 PostgREST 馬上重新讀資料表結構，不用等它自己發現
notify pgrst, 'reload schema';
