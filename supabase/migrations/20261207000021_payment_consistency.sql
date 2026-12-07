-- 021 付款、退款、綠界流程的一致性（ACID）修正（12/07，使用者要求「收退兩邊要符合 ACID，前面綠界也是」）
--
-- 12/07 請 Codex、agy 各自檢查整個金流，找到約 20 個「時間順序剛好碰在一起，錢的狀態就對不上」的地方，
-- 修正計畫兩人審過（D:\AI討論資料夾\venue-booking-platform\2026-12-07\ACID檢查\）。原則：錢收了一定找得到、該退的一定會退。
-- 這支只改資料庫，後端（server/utils/payments.ts、scheduled.ts、refunds.ts、bank.ts、webhook）同一次一起改。
--
-- 一、統一的鎖順序（所有金流函式都照這個順序，拿到鎖之後才重新讀狀態、判斷）
--     預約（依編號）→ 付款 → 退款 → 會員（依編號）→ 場地（for share）→ 時段寫入 → 收據編號（最後）
--     以前 mark_paid、mark_payment_returned、mark_payment_failed、finish_confirming_query 是「付款 → 預約」，
--     complete_refund 是「退款 → 收據編號 → 付款 → 預約」，跟 cancel_booking、create_refund 的「預約 → 付款」相反，
--     兩個同時處理同一筆預約時會互相等（死結），PostgreSQL 會中止其中一個；中止的如果是退款成功，
--     銀行已經轉出、本站卻沒記到。改成先不加鎖查出預約編號（付款、退款的預約編號建立後不會變），先鎖預約。
--     收據編號一律最後拿：它是全站同一天共用的鎖，握著它去等別的鎖會卡住所有人的付款或退款。
--
-- 二、這支修的問題（F 編號對照修正計畫）
--   F1  金額不符：mark_paid 在同一個交易裡記到付款上（anomaly、實收金額、發現時間），不再靠 webhook 事後補寫；
--       有異常的付款不再自動查詢、不算「還在等確認」；管理者核實後才可以退回實收金額（admin_accept_mismatch）
--   F3  同一預約第二筆付款也刷卡成功：照樣入帳、開收據，標成「重複付款」（extra_reason），一定要退；
--       顧客填帳戶建立退款（create_extra_refund），退款成功只改這筆付款，不動原本的預約
--   F5  晚到的付款撞上別人「已過期、排程還沒清」的保留：先照編號鎖住那些預約、清掉，再寫時段；
--       之後才冒出來的（極少見）丟 RETRY_SLOT，後端整筆重試，不直接判退款
--   F6  兩筆期限內導回、一筆查滿 3 次後另一筆失敗：不再把預約退回待付款（會被記一次未付款）
--   F7  剛過期的待付款入帳：時段還在自己手上就直接成立，不先記未付款再扣回；
--       未付款禁約蓋掉「取消太多次」的禁約時記下來，扣回解除時還原；每次扣回都重新算那個月夠不夠 3 次
--   F8  判斷期限、開場、取消截止一律用拿到鎖之後的實際時間（clock_timestamp），入帳時間也用同一個；另存綠界的實際付款時間
--   F9  已驗證的綠界通知加 processed_at：處理完才填，中途失敗的由排程重播（後端）
--   F10、F11 模擬銀行：多存結果種類（帳號有誤、被查詢封住的序號），查詢和轉帳互斥（後端用主鍵「先寫先贏」）
--   F12 退款成功／失敗／重轉可以帶管理者編號，同一個交易寫操作紀錄（後台「重新查詢」）
--   F13 complete_refund、retry_refund 等改成上面的鎖順序
--   F16 付款查詢領取（lease_until），兩輪排程不會同時問綠界同一筆
--   F17 取消第 5 筆待付款的禁約：先鎖會員再數今天取消幾次
--   F18 「今天取消幾次」的重新起算點改看預約真正成立的時間（confirmed_at），晚到付款變成待退款的不算
--   F19 收據編號超過 9999 不再被截斷撞號
--   另外：reset_unpaid_counts 照會員編號先鎖再改；create_booking 的建立時間、付款期限用實際時間
--
-- 001～020 已經套到正式資料庫，照舊用 create or replace；參數有變的先 drop 舊版（PostgREST 用名稱呼叫時不能有兩個版本）。

-- ═════════════════════════════════════ 欄位 ═════════════════════════════════════

-- 付款
alter table public.payments
  -- F3：不是用來成立預約、收了要退的款項。duplicate 同一預約已經有成立的付款；amount_mismatch 金額不符、管理者核實後要退
  add column extra_reason    text constraint chk_payments_extra check (extra_reason in ('duplicate', 'amount_mismatch')),
  -- F1：綠界實際收到的金額（只有跟預約金額不一樣時才記）
  add column received_amount int constraint chk_payments_received check (received_amount > 0),
  -- F1／F9：要管理者看的異常。amount_mismatch 金額不符；unresolved 對帳查了 24 小時還是不知道有沒有付
  add column anomaly         text constraint chk_payments_anomaly check (anomaly in ('amount_mismatch', 'unresolved')),
  add column anomaly_at      timestamptz,
  -- F8：綠界記錄的實際付款時間（PaymentDate）；paid_at 是本站入帳的時間
  add column ecpay_paid_at   timestamptz,
  -- F2：查詢回了不認得的代碼幾次（連續 3 次才算一次查詢）
  add column unknown_count   smallint not null default 0 constraint chk_payments_unknown check (unknown_count >= 0),
  -- F9：一般查詢結束後，建立後 2 小時、24 小時各再對帳一次，記查了幾次
  add column reconcile_count smallint not null default 0 constraint chk_payments_reconcile check (reconcile_count >= 0),
  -- F15／F16：上次向綠界查的時間（排程先查沒查過、最久沒查的）、這一輪排程領取到什麼時候
  add column last_queried_at timestamptz,
  add column lease_until     timestamptz,
  -- F16：這一輪領取的識別值。寫回時比對，領取過期、被下一輪接手後，舊一輪的結果寫不回去（Codex 第 5 輪）
  add column lease_token     uuid;
-- 021 以前建立、超過 48 小時的付款照舊規則處理完了，不再對帳（對帳不設時間上限，不先標掉會整批重查舊資料）。
-- 預約還卡在付款確認中的例外（綠界一直沒回應、查不完的舊單）：留著對帳資格，套用後由對帳接手，
-- 查到已付款就入帳，最後還是不知道就轉人工並收尾預約（Codex 第 6 輪）
update public.payments p set reconcile_count = 2
 where p.created_at < now() - interval '48 hours'
   and not exists (select 1 from public.bookings b where b.id = p.booking_id and b.status = 'payment_confirming');
comment on column public.payments.extra_reason is '不用來成立預約、收了要退的款項：duplicate 重複付款、amount_mismatch 金額不符經管理者核實（021）';
comment on column public.payments.anomaly is '要管理者處理的異常：amount_mismatch 金額不符、unresolved 對帳 24 小時仍無結果（021）';

-- 一筆預約只能有一筆「用來成立預約」的成功付款；重複付款、核實後的金額不符不算（F3）
drop index public.uq_booking_paid;
create unique index uq_booking_paid on public.payments (booking_id)
  where status not in ('pending', 'failed') and extra_reason is null;
-- 同一筆綠界交易只能入帳一次（F3：Codex 第 2 輪）
create unique index uq_payments_ecpay_trade on public.payments (ecpay_trade_no)
  where status in ('paid', 'refunded') and ecpay_trade_no is not null and ecpay_trade_no <> '';
-- 排程挑要查的付款（F15）
create index idx_payments_pending_queue on public.payments (last_queried_at nulls first, id) where status in ('pending', 'failed');

-- 綠界通知：處理完才填（F9）。既有的通知當成已處理（都已經入帳或是測試、假通知），不重播
alter table public.payment_notifications
  add column processed_at timestamptz,
  add column result       text;
-- 舊版把金額不符記在通知上（is_valid = false、invalid_reason = amount_mismatch），後台改讀付款上的欄位，回填過去。
-- 實收金額照通知的 TradeAmt，不是正整數就記成實收不明（Codex 第 3 輪）。
-- 先回填這個、再回填下面的「需人工對帳」：同一筆兩種舊通知都有時，有金額證據的優先（Codex 第 5 輪）
update public.payments p
   set anomaly = 'amount_mismatch',
       received_amount = case when x.amt ~ '^[1-9][0-9]{0,8}$' then x.amt::int end,
       -- 綠界交易編號跟金額是同一份證據，一起回填（Codex 第 6 輪）
       ecpay_trade_no = case when x.amt ~ '^[1-9][0-9]{0,8}$' then coalesce(nullif(x.trade_no, ''), p.ecpay_trade_no) else p.ecpay_trade_no end,
       anomaly_at = x.received_at
  from (
    select distinct on (merchant_trade_no) merchant_trade_no, payload->>'TradeAmt' as amt, payload->>'TradeNo' as trade_no, received_at
      from public.payment_notifications
     where invalid_reason = 'amount_mismatch'
     order by merchant_trade_no, id
  ) x
 where p.merchant_trade_no = x.merchant_trade_no and p.status in ('pending', 'failed') and p.anomaly is null;

-- 既有的通知當成已處理，除了「綠界說付款成功、付款卻還沒入帳」的（舊版入帳前中斷，Codex 第 3、4 輪）：
--   24 小時內收到的留給排程重播；更早的不在重播範圍，付款標「需人工對帳」（下面回填），由管理者在後台重新查詢
update public.payment_notifications n set processed_at = n.received_at
 where not n.is_valid
    or coalesce(n.payload->>'RtnCode', '') <> '1'
    or coalesce(n.payload->>'SimulatePaid', '0') = '1'
    or not exists (select 1 from public.payments p where p.merchant_trade_no = n.merchant_trade_no and p.status in ('pending', 'failed'));
update public.payments p set anomaly = 'unresolved', anomaly_at = now()
 where p.status in ('pending', 'failed') and p.anomaly is null
   and exists (select 1 from public.payment_notifications n
                where n.merchant_trade_no = p.merchant_trade_no and n.processed_at is null and n.received_at < now() - interval '24 hours');
update public.payment_notifications n set processed_at = n.received_at, result = 'legacy_unresolved'
 where n.processed_at is null and n.received_at < now() - interval '24 hours';
create index idx_notifications_unprocessed on public.payment_notifications (id) where processed_at is null and is_valid;

-- 退款：重複付款、金額不符的退款原因（F3）；上次向銀行查的時間（F15）
alter table public.refunds drop constraint chk_refunds_reason;
alter table public.refunds add constraint chk_refunds_reason
  check (reason in ('customer_cancel', 'late_payment', 'venue_cancel', 'extra_payment'));
alter table public.refunds add column last_checked_at timestamptz;

-- 模擬銀行：transferred 照舊代表「已轉出」；沒轉出的再分三種（F10、F11）
--   not_transferred 銀行收到了但沒轉出去；invalid_account 帳號有誤；rejected 查詢時還沒收到、被查詢封住（之後同序號不能再轉）
-- 被查詢封住的紀錄沒有帳號、金額，所以這三欄改成可以空
alter table public.mock_bank_transfers
  add column status text,
  alter column account_hash drop not null,
  alter column account_tail drop not null,
  alter column amount drop not null;
update public.mock_bank_transfers set status = case when transferred then 'transferred' else 'not_transferred' end;
alter table public.mock_bank_transfers
  alter column status set not null,
  add constraint chk_mock_bank_status check (status in ('transferred', 'not_transferred', 'invalid_account', 'rejected')),
  add constraint chk_mock_bank_transferred check (transferred = (status = 'transferred'));

-- 預約：真正成立的時間（F18）。既有的：已付款、或取消已付款的（建了 customer_cancel 退款）用付款時間
alter table public.bookings add column confirmed_at timestamptz;
update public.bookings b set confirmed_at = b.paid_at
 where b.paid_at is not null
   and (b.status = 'paid' or exists (select 1 from public.refunds r where r.booking_id = b.id and r.reason = 'customer_cancel'));

-- 會員：目前未付款禁約是哪個月造成的、它蓋掉的「取消太多次」禁約（F7）
alter table public.users
  add column unpaid_ban_month    text constraint chk_users_unpaid_ban_month check (unpaid_ban_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  add column replaced_ban_until  timestamptz,
  add column replaced_ban_reason text constraint chk_users_replaced_ban check (replaced_ban_reason in ('cancel_limit'));
-- 既有的未付款禁約（原因空的是 008 以前的，也是未付款）：當成 unpaid_month 那個月造成的
update public.users set unpaid_ban_month = unpaid_month
 where banned_until > now() and (ban_reason is null or ban_reason = 'unpaid') and unpaid_month is not null;

-- 會員：是不是 BDD 的測試帳號（line_user_id 是 test- 開頭）。正式排程在資料庫端用它排除測試帳號（agy 第 3、4 輪）：
-- 直接寫 not like 會把已刪除帳號（line_user_id 清空）一起排掉，它們的付款、退款就再也沒人查
alter table public.users
  add column is_test boolean generated always as (coalesce(line_user_id, '') like 'test-%') stored;

-- ═════════════════════════════════════ 小工具 ═════════════════════════════════════

-- F19：收據編號。四碼是最短寬度，第 10000 張起保留完整數字（以前 lpad 會截成 1000，撞到同一天第 1000 張）
create or replace function public.next_receipt_no(p_prefix text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_day  text := to_char(now() at time zone 'Asia/Taipei', 'YYYYMMDD');
  v_head text;
  v_last int;
  v_next text;
begin
  v_head := p_prefix || v_day || '-';
  -- 鎖的編號用「前綴＋日期」算出來：R 和 F（退款收據）、不同天，各用各的鎖。呼叫的函式要最後才叫這支（021 鎖順序）
  perform pg_advisory_xact_lock(hashtextextended(v_head, 0));

  if p_prefix = 'R' then
    select coalesce(max(substring(receipt_no from length(v_head) + 1)::int), 0) into v_last
      from public.payments where receipt_no like v_head || '%';
  else
    select coalesce(max(substring(refund_receipt_no from length(v_head) + 1)::int), 0) into v_last
      from public.refunds where refund_receipt_no like v_head || '%';
  end if;

  v_next := (v_last + 1)::text;
  return v_head || case when length(v_next) >= 4 then v_next else lpad(v_next, 4, '0') end;
end;
$$;

-- 這筆預約還有沒有「期限內導回、還在等確認」的付款（同一條規則以前散在三個函式裡，021 起都叫這支）。
-- 有異常（金額不符）的不算：它不會再被查，算進來的話預約會一直卡在付款確認中（agy 第 2 輪）
create function public.has_waiting_payment(p_booking_id bigint, p_except_payment_id bigint, p_expires_at timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.payments p
     where p.booking_id = p_booking_id and p.id <> p_except_payment_id
       and p.status = 'pending' and p.anomaly is null
       and p.returned_at is not null and p.returned_at < p_expires_at
       and p.query_count < 3
  );
$$;

-- 付款確認中的預約，最後一筆在等的付款確定沒成立（失敗、金額不符）之後怎麼收尾（F6）：
--   期限還沒到                                   → 退回待付款，顧客可以再付一次（原規則）
--   期限已過，而且同預約有「期限內導回、查滿 3 次還沒結果」或金額不符的付款 → 付款確認逾時：失效、不算未付款次數
--   期限已過，其他情況（單純付款失敗）              → 退回待付款，交給逾時處理照常記未付款次數（原規則）
-- 呼叫前要先鎖住預約和這筆付款
create function public.settle_confirming_booking(p_booking_id bigint, p_payment_id bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_booking public.bookings;
begin
  select * into v_booking from public.bookings where id = p_booking_id;
  if v_booking.status <> 'payment_confirming' or public.has_waiting_payment(p_booking_id, p_payment_id, v_booking.expires_at) then
    return;
  end if;
  if v_booking.expires_at <= clock_timestamp() and exists (
    select 1 from public.payments p
     where p.booking_id = p_booking_id and p.status = 'pending'
       and p.returned_at is not null and p.returned_at < v_booking.expires_at
       and (p.query_count >= 3 or p.anomaly is not null)
  ) then
    perform public.expire_confirming_booking(p_booking_id);
  else
    update public.bookings set status = 'pending' where id = p_booking_id;
  end if;
end;
$$;

-- ═════════════════════════════════════ 未付款次數與禁約（F7） ═════════════════════════════════════

-- 釋放一筆逾時的待付款。跟 019 的差別只在禁約那段：
--   用未付款禁約蓋掉還沒到期的「取消太多次」禁約時，記下被蓋掉的到期日（扣回解除時還原）；記下這個禁約是哪個月造成的
-- 呼叫前要先鎖住這筆預約和這位會員（021 鎖順序）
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
  v_now          timestamptz := clock_timestamp();
begin
  update public.bookings
     set status = 'expired', unpaid_counted = false
   where id = p_booking_id and status = 'pending' and expires_at <= v_now
  returning user_id, expires_at into v_user_id, v_expires_at;
  if not found then
    return;
  end if;

  delete from public.booking_slots where booking_id = p_booking_id;

  v_month := public.taipei_month(v_expires_at);
  select * into v_user from public.users where id = v_user_id for update;

  if v_month < to_char(date_trunc('month', v_now at time zone 'Asia/Taipei') - interval '1 month', 'YYYY-MM')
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

  -- 到 3 次：沒在禁約中、或正在「取消太多次」的 3 天禁約中，改成未付款禁約 1 個月
  if v_unpaid_count >= 3
     and (v_user.banned_until is null or v_user.banned_until <= v_now or v_user.ban_reason = 'cancel_limit') then
    update public.users
       set banned_until = ((v_now at time zone 'Asia/Taipei') + interval '1 month') at time zone 'Asia/Taipei',
           ban_reason = 'unpaid',
           unpaid_ban_month = v_month,
           replaced_ban_until  = case when v_user.ban_reason = 'cancel_limit' and v_user.banned_until > v_now then v_user.banned_until end,
           replaced_ban_reason = case when v_user.ban_reason = 'cancel_limit' and v_user.banned_until > v_now then 'cancel_limit' end
     where id = v_user_id;
    update public.bookings set triggered_ban = true where id = p_booking_id;
  end if;
end;
$$;

-- 扣回一筆逾時記下的未付款次數（晚到的付款讓預約成立、或期限內付清卻變成待退款）。呼叫前要先鎖住這筆預約和這位會員。
-- 跟 015 的差別（F7，兩人第 1、2 輪）：
--   * 不再只看「是不是這筆造成的禁約」：每次扣回都重新算目前的未付款禁約那個月還夠不夠 3 次，不夠就解除。
--     以前四次未付款、造成禁約的第 3 筆先補付（剩 3 次、清掉 triggered_ban），之後第 4 筆補付剩 2 次卻不會解除
--   * 解除時，被它蓋掉、還沒到期的「取消太多次」禁約還原回去（以前會連同一起消失）
create or replace function public.undo_unpaid_count(p_booking_id bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_booking public.bookings;
  v_user    public.users;
  v_month   text;
  v_counter smallint;
  v_rows    int;
  v_now     timestamptz := clock_timestamp();
begin
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found or not v_booking.unpaid_counted then
    return;
  end if;
  v_month := public.taipei_month(v_booking.expires_at);
  update public.bookings set unpaid_counted = false, triggered_ban = false where id = p_booking_id;

  update public.users set unpaid_count = greatest(unpaid_count - 1, 0)
   where id = v_booking.user_id and unpaid_month = v_month;

  select * into v_user from public.users where id = v_booking.user_id;
  -- 只處理「這個月造成的、還沒到期的未付款禁約」。原因是空的是 008 以前的舊禁約，也是未付款
  if v_user.banned_until is null or v_user.banned_until <= v_now
     or not (v_user.ban_reason is null or v_user.ban_reason = 'unpaid')
     or v_user.unpaid_ban_month is distinct from v_month then
    return;
  end if;

  -- 那個月還算著的次數：unpaid_count（同一個月才算）和「那個月還算著的逾時筆數」取大的。
  -- 月初歸零後 unpaid_count 已經是 0，只看它會誤解禁（015 的做法）
  v_counter := case when v_user.unpaid_month = v_month then v_user.unpaid_count else 0 end;
  select count(*) into v_rows from public.bookings
   where user_id = v_booking.user_id and unpaid_counted and public.taipei_month(expires_at) = v_month;
  if greatest(v_counter, v_rows) >= 3 then
    return;
  end if;

  if v_user.replaced_ban_until is not null and v_user.replaced_ban_until > v_now then
    update public.users
       set banned_until = v_user.replaced_ban_until, ban_reason = v_user.replaced_ban_reason,
           unpaid_ban_month = null, replaced_ban_until = null, replaced_ban_reason = null
     where id = v_booking.user_id;
  else
    -- banned_until 清空時，觸發器會把 ban_reason 一起清掉（008）
    update public.users
       set banned_until = null, unpaid_ban_month = null, replaced_ban_until = null, replaced_ban_reason = null
     where id = v_booking.user_id;
  end if;
end;
$$;

-- 每月 1 日未付款次數歸零。跟 015 的差別：先照會員編號鎖住要改的人再改（Codex 第 2 輪：
-- 一次 update 多位會員沒有固定順序，可能跟「照編號鎖多位會員」的 create_booking、expire_bookings 反過來等）
create or replace function public.reset_unpaid_counts()
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_ids         bigint[];
  v_count       int;
  v_month       text := public.taipei_month(now());
  v_month_start timestamptz := date_trunc('month', now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei';
  v_prev_start  timestamptz := (date_trunc('month', now() at time zone 'Asia/Taipei') - interval '1 month') at time zone 'Asia/Taipei';
begin
  v_ids := array(
    select u.id from public.users u
     where u.unpaid_count <> 0
       and (u.unpaid_month is null or u.unpaid_month < v_month)
       and not exists (
         select 1 from public.bookings b
          where b.user_id = u.id and b.status = 'pending' and b.expires_at >= v_prev_start and b.expires_at < v_month_start
       )
     order by u.id
       for update
  );
  update public.users set unpaid_count = 0 where id = any(v_ids) and unpaid_count <> 0;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ═════════════════════════════════════ 預約、付款 ═════════════════════════════════════

-- 建立預約。跟 016 只差建立時間：預約的建立時間、付款期限都用拿到場地鎖之後的實際時間（F8，Codex 第 2 輪）。
-- 以前期限是交易開始時間 now() 加 15 分鐘，等場地鎖等得久會吃掉付款時間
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
  v_created_at timestamptz;
  v_expires_at timestamptz;
  v_taken_hour int;
  v_stale_id   bigint;
  v_stale_ids  bigint[];
  v_cutoff     timestamptz;
begin
  -- 1. 想訂的時段如果被「已經過期的待付款」占著，先把它釋放掉（以時間為準，不等每分鐘的排程）。
  --    先照編號鎖住這些過期預約，再照編號鎖會員（016 的做法，原因見 016）
  v_stale_ids := array(
    select b.id
      from public.bookings b
     where b.id in (
             select s.booking_id
               from public.booking_slots s
              where s.venue_id = p_venue_id and s.date = p_date
                and s.hour >= p_start_hour and s.hour < p_start_hour + p_hours
           )
       and b.status = 'pending' and b.expires_at <= clock_timestamp()
     order by b.id
       for update of b
  );
  perform 1 from public.users
   where id = p_user_id
      or id in (select user_id from public.bookings where id = any(v_stale_ids))
   order by id
   for update;
  foreach v_stale_id in array v_stale_ids loop
    perform public.expire_booking(v_stale_id);
  end loop;

  -- 2. 鎖住這個使用者這一列再檢查（同一個人同時送出兩筆時，「待付款最多 2 筆」才數得準）
  select * into v_user from public.users where id = p_user_id for update;
  if not found or v_user.deleted_at is not null or v_user.deletion_requested_at is not null then
    raise exception 'UNAUTHENTICATED';
  end if;
  if v_user.suspended_at is not null then
    raise exception 'SUSPENDED' using detail = coalesce(v_user.suspend_reason, '');
  end if;
  if v_user.banned_until is not null and v_user.banned_until > clock_timestamp() then
    raise exception 'BANNED' using detail = v_user.banned_until::text;
  end if;

  select count(*) into v_pending
    from public.bookings
   where user_id = p_user_id and status = 'pending' and expires_at > clock_timestamp();
  if v_pending >= 2 then
    raise exception 'PENDING_LIMIT';
  end if;

  -- 3. 場地要存在、啟用中，時段要在它的開放時間內（for share：管理者改場地會等這筆，這筆也等管理者改完）
  select * into v_venue from public.venues where id = p_venue_id and is_active for share;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  if p_hours < 1 or p_hours > 3
     or p_start_hour < v_venue.open_hour
     or p_start_hour + p_hours > v_venue.close_hour then
    raise exception 'SLOT_NOT_BOOKABLE';
  end if;
  v_cutoff := (p_date + make_interval(hours => p_start_hour)) at time zone 'Asia/Taipei' - interval '15 minutes';
  if clock_timestamp() > v_cutoff then
    raise exception 'SLOT_NOT_BOOKABLE';
  end if;

  -- 4. 建立預約並鎖住時段。建立時間、付款期限用現在的實際時間（021）
  v_created_at := clock_timestamp();
  v_expires_at := v_created_at + interval '15 minutes';
  begin
    insert into public.bookings (user_id, venue_id, date, start_hour, hours, price_per_hour, amount, created_at, expires_at)
    values (p_user_id, p_venue_id, p_date, p_start_hour, p_hours,
            v_venue.price_per_hour, v_venue.price_per_hour * p_hours, v_created_at, v_expires_at)
    returning id into v_booking_id;

    insert into public.booking_slots (venue_id, date, hour, booking_id)
    select p_venue_id, p_date, h, v_booking_id
      from generate_series(p_start_hour, p_start_hour + p_hours - 1) as h;
  exception when unique_violation then
    select min(hour) into v_taken_hour
      from public.booking_slots
     where venue_id = p_venue_id and date = p_date
       and hour >= p_start_hour and hour < p_start_hour + p_hours;
    raise exception 'SLOT_TAKEN' using detail = coalesce(v_taken_hour, p_start_hour)::text;
  end;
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

-- 開始付款。跟 006 只差時間判斷用拿到預約鎖之後的實際時間（F8）
create or replace function public.start_payment(p_user_id bigint, p_booking_id bigint, p_trade_no text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_booking    public.bookings;
  v_venue_name text;
  v_payment_id bigint;
  v_now        timestamptz;
begin
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found or v_booking.user_id <> p_user_id then
    raise exception 'NOT_FOUND';
  end if;
  if v_booking.status <> 'pending' then
    raise exception 'INVALID_STATE';
  end if;
  -- 付款期限是 15 分鐘，第 13 分鐘起不讓人再進綠界（功能清單第 11 題）
  v_now := clock_timestamp();
  if v_now >= v_booking.created_at + interval '13 minutes' or v_now >= v_booking.expires_at then
    raise exception 'PAYMENT_WINDOW_CLOSED';
  end if;

  insert into public.payments (booking_id, merchant_trade_no, amount)
  values (p_booking_id, p_trade_no, v_booking.amount)
  returning id into v_payment_id;

  select name into v_venue_name from public.venues where id = v_booking.venue_id;
  return jsonb_build_object(
    'payment_id', v_payment_id, 'amount', v_booking.amount, 'venue_name', v_venue_name,
    'date', v_booking.date, 'start_hour', v_booking.start_hour, 'hours', v_booking.hours
  );
end;
$$;

-- 顧客付完款被導回。跟 017 的差別：先鎖預約再鎖付款（021 鎖順序）；有異常（金額不符）的付款只記導回時間，
-- 不把預約推進付款確認中（F1，Codex 第 2 輪：它已經不會再被查，進了確認中就沒人收尾）
create or replace function public.mark_payment_returned(p_trade_no text)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_booking_id bigint;
  v_payment    public.payments;
  v_booking    public.bookings;
  v_now        timestamptz;
begin
  select booking_id into v_booking_id from public.payments where merchant_trade_no = p_trade_no;
  if not found then
    return null;
  end if;
  select * into v_booking from public.bookings where id = v_booking_id for update;
  select * into v_payment from public.payments where merchant_trade_no = p_trade_no for update;
  -- 通知已經先到了（已付款或失敗）就不用做任何事
  if v_payment.status <> 'pending' then
    return v_booking_id;
  end if;
  perform 1 from public.users where id = v_booking.user_id for update;
  perform 1 from public.venues where id = v_booking.venue_id for share;
  v_now := clock_timestamp();
  update public.payments set returned_at = coalesce(returned_at, v_now) where id = v_payment.id;
  if v_payment.anomaly is not null then
    return v_booking_id;
  end if;
  if v_booking.status = 'pending' and v_booking.expires_at <= v_now then
    perform public.expire_booking(v_booking.id);
  elsif v_booking.status = 'pending' then
    update public.bookings set status = 'payment_confirming' where id = v_booking.id;
  end if;
  return v_booking_id;
end;
$$;

-- 付款失敗。跟 015 的差別：先鎖預約再鎖付款；付款確認中的收尾改叫 settle_confirming_booking（F6）。
-- 金額不符的付款收到失敗通知不動（綠界已經說收了錢，交給管理者核實）
create or replace function public.mark_payment_failed(p_trade_no text, p_ecpay_trade_no text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_booking_id bigint;
  v_payment    public.payments;
begin
  select booking_id into v_booking_id from public.payments where merchant_trade_no = p_trade_no;
  if not found then
    return;
  end if;
  perform 1 from public.bookings where id = v_booking_id for update;
  select * into v_payment from public.payments where merchant_trade_no = p_trade_no for update;
  if v_payment.status <> 'pending' or v_payment.anomaly is not null then
    return; -- 已經處理過（綠界重送），或金額不符等管理者核實
  end if;
  update public.payments
     set status = 'failed', ecpay_trade_no = nullif(p_ecpay_trade_no, ''), lease_until = null, last_queried_at = clock_timestamp()
   where id = v_payment.id;
  perform public.settle_confirming_booking(v_booking_id, v_payment.id);
end;
$$;

-- 付款確認中：記一次查詢，最後一次還沒付就收尾。跟 015 的差別：先鎖預約再鎖付款；「還有別筆在等」用 has_waiting_payment；
-- 順便記查詢時間、放掉這一輪的領取（F15、F16）
drop function public.finish_confirming_query(bigint, int);

create function public.finish_confirming_query(p_payment_id bigint, p_query_count int, p_lease_token uuid default null)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_booking_id bigint;
  v_payment    public.payments;
  v_booking    public.bookings;
  v_expired    boolean := false;
begin
  if p_query_count is null or p_query_count not between 0 and 2 then
    return jsonb_build_object('counted', false, 'expired', false);
  end if;
  select booking_id into v_booking_id from public.payments where id = p_payment_id;
  if not found then
    return jsonb_build_object('counted', false, 'expired', false);
  end if;
  select * into v_booking from public.bookings where id = v_booking_id for update;
  select * into v_payment from public.payments where id = p_payment_id for update;
  -- p_lease_token：排程帶這一輪領取的識別值，領取已經被下一輪接手就不寫（Codex 第 5 輪）
  if v_payment.status <> 'pending' or v_payment.anomaly is not null or v_payment.returned_at is null
     or v_payment.query_count <> p_query_count
     or (p_lease_token is not null and v_payment.lease_token is distinct from p_lease_token) then
    return jsonb_build_object('counted', false, 'expired', false);
  end if;
  if v_booking.status <> 'payment_confirming' or v_payment.returned_at >= v_booking.expires_at then
    return jsonb_build_object('counted', false, 'expired', false);
  end if;

  update public.payments
     set query_count = query_count + 1, unknown_count = 0, last_queried_at = clock_timestamp()
   where id = v_payment.id;

  if p_query_count + 1 >= 3 and not public.has_waiting_payment(v_booking.id, v_payment.id, v_booking.expires_at) then
    v_expired := public.expire_confirming_booking(v_booking.id);
  end if;
  return jsonb_build_object('counted', true, 'expired', v_expired);
end;
$$;

-- 其他付款（預約已失效、已取消、已由別筆成立…）記一次「還沒付」的查詢。以前後端直接 update，021 起統一由這支做，
-- 只在次數還是原本的時候才加（兩輪排程重疊也只加一次）。回傳有沒有加到
create function public.count_payment_query(p_payment_id bigint, p_query_count int, p_lease_token uuid default null)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.payments
     set query_count = query_count + 1, unknown_count = 0, last_queried_at = clock_timestamp()
   where id = p_payment_id and query_count = p_query_count and status = 'pending' and anomaly is null
     and (p_lease_token is null or lease_token = p_lease_token);
  return found;
end;
$$;

-- F2：查詢回了不認得的代碼。連續第 3 次才當成一次「還沒付」的查詢（交給上面兩支），之前只記次數、放掉領取。
-- 回傳 true 表示這次要當成一次查詢
create function public.note_unknown_query(p_payment_id bigint, p_lease_token uuid default null)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_count smallint;
begin
  update public.payments
     set unknown_count = unknown_count + 1, last_queried_at = clock_timestamp()
   where id = p_payment_id and status = 'pending' and (p_lease_token is null or lease_token = p_lease_token)
  returning unknown_count into v_count;
  return coalesce(v_count, 0) >= 3;
end;
$$;

-- F9：一般查詢結束後的對帳（建立後 2 小時、24 小時）。p_reconcile_count 是這次對帳前的次數，一樣只在次數沒變時才加。
-- 最後一次對帳還是不知道結果（p_unresolved：被導回過、或綠界一直回不認得的代碼），標成要人工對帳。
-- 綠界明確回「還沒付」、也沒被導回過的（顧客進了綠界就關掉），安靜結束，不標（agy 第 2 輪）。
-- 標成需人工對帳時，預約如果因為這筆還在付款確認中，照「確定沒成立」收尾（付款確認逾時、釋放時段），不會一直卡著（Codex 第 4 輪）。
-- 不清領取（領取 2 分鐘自己過期），逾時的舊一輪寫回才不會清掉新一輪的領取
create function public.finish_reconcile(p_payment_id bigint, p_reconcile_count int, p_unresolved boolean, p_lease_token uuid default null)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_booking_id bigint;
  v_flag       boolean := p_reconcile_count + 1 >= 2 and p_unresolved;
begin
  select booking_id into v_booking_id from public.payments where id = p_payment_id;
  if not found then
    return false;
  end if;
  perform 1 from public.bookings where id = v_booking_id for update;
  update public.payments
     set reconcile_count = reconcile_count + 1, last_queried_at = clock_timestamp(),
         anomaly = case when v_flag and anomaly is null then 'unresolved' else anomaly end,
         anomaly_at = case when v_flag and anomaly is null then clock_timestamp() else anomaly_at end
   where id = p_payment_id and reconcile_count = p_reconcile_count and status in ('pending', 'failed')
     and (p_lease_token is null or lease_token = p_lease_token);
  if not found then
    return false;
  end if;
  if v_flag then
    perform public.settle_confirming_booking(v_booking_id, p_payment_id);
  end if;
  return true;
end;
$$;

-- 付款成功：入帳、產生收據。回傳的 result：
--   paid            預約成立
--   refund_pending  錢收了、預約沒成立（期限過了且時段沒了、場次已開始、自己取消後才付）→ 待退款
--   duplicate_paid  這筆預約已經由別筆付款成立了：照樣入帳、開收據，標成重複付款，要退（F3）
--   already_paid    之前就入帳過了（綠界重送、通知和查詢同時到）
--   amount_mismatch 金額不符：付款上記下異常、實收金額，交給管理者（F1）
--   not_found       找不到這筆付款
-- 錯誤：RETRY_SLOT（要重寫的時段被一筆「剛剛才過期」的待付款占著，還沒鎖到它；後端整筆重試）
--
-- 跟 017 的差別：
--   * 鎖順序改成「預約（自己的和要清掉的過期預約，照編號）→ 付款 → 會員（照編號）→ 場地 → 時段 → 收據編號」
--   * 金額不符、重複付款都在這個交易裡記下來（F1、F3）
--   * 剛過期、排程還沒處理的待付款：時段還在自己手上、條件都符合就直接成立，不先記未付款再扣回（F7）
--   * 已失效的晚到付款：先清掉占著時段的別人過期預約再寫時段（F5）
--   * 時間一律用拿到鎖之後的實際時間；paid_at 是入帳時間，綠界的付款時間另存 ecpay_paid_at（F8）
drop function public.mark_paid(text, int, text, text, timestamptz);

create function public.mark_paid(p_trade_no text, p_amount int, p_ecpay_trade_no text, p_payment_type text, p_paid_at timestamptz default null)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_booking_id  bigint;
  v_payment     public.payments;
  v_booking     public.bookings;
  v_venue       public.venues;
  v_stale_ids   bigint[];
  v_locked_ids  bigint[];
  v_stale_id    bigint;
  v_name        text;
  v_receipt_no  text;
  v_result      text;
  v_starts_at   timestamptz;
  v_slot_free   boolean;
  v_now         timestamptz;
  v_venue_ok    boolean;
  v_check_start boolean := false; -- 這筆的結果跟「開場了沒」有關，拿到收據編號後要再確認一次（Codex 第 3 輪）
  v_undo        boolean := false; -- 要扣回這筆逾時記下的未付款次數
begin
  -- 1. 先不加鎖查出是哪筆預約（付款的預約編號建立後不會變）
  select booking_id into v_booking_id from public.payments where merchant_trade_no = p_trade_no;
  if not found then
    return jsonb_build_object('result', 'not_found');
  end if;

  -- 2. 照編號一次鎖住：自己的預約，和占著自己時段、已經過期的待付款（晚到付款要重寫時段時會清掉它們，F5）。
  --    跟 create_booking 一樣「先鎖所有預約、再照編號鎖會員」，不會跟它、跟排程互相等
  v_stale_ids := array(
    select distinct s.booking_id
      from public.booking_slots s
      join public.bookings me on me.id = v_booking_id
     where s.venue_id = me.venue_id and s.date = me.date
       and s.hour >= me.start_hour and s.hour < me.start_hour + me.hours
       and s.booking_id is not null and s.booking_id <> v_booking_id
  );
  v_locked_ids := array(
    select b.id from public.bookings b
     where b.id = v_booking_id
        or (b.id = any(v_stale_ids) and b.status = 'pending' and b.expires_at <= clock_timestamp())
     order by b.id
       for update of b
  );
  v_stale_ids := array(select x from unnest(v_locked_ids) as x where x <> v_booking_id);
  select * into v_booking from public.bookings where id = v_booking_id;

  -- 3. 付款
  select * into v_payment from public.payments where merchant_trade_no = p_trade_no for update;
  if v_payment.status in ('paid', 'refunded') then
    return jsonb_build_object('result', 'already_paid', 'booking_id', v_booking_id, 'receipt_no', v_payment.receipt_no);
  end if;

  -- 4. 會員（自己，和要清掉的過期預約的主人），照編號
  perform 1 from public.users
   where id = v_booking.user_id or id in (select user_id from public.bookings where id = any(v_stale_ids))
   order by id
   for update;

  -- 5. 金額不符（F1）：記在付款上（實收金額、第一次發現的時間），不再自動查詢。付款和預約都不成立。
  --    預約如果是因為這筆在付款確認中，照「確定沒成立」收尾（settle_confirming_booking）
  if p_amount is distinct from v_booking.amount then
    update public.payments
       -- 綠界給的金額不是正數（空的、不是整數，後端轉成 -1）就記成實收不明（null）：寫進去會撞 received_amount > 0 的檢查、
       -- 整筆回滾、異常記不下來（agy 第 3 輪）。實收不明的 admin_accept_mismatch 會擋，要管理者去綠界後台核對
       set anomaly = 'amount_mismatch', received_amount = case when p_amount > 0 then p_amount else received_amount end, anomaly_at = coalesce(anomaly_at, clock_timestamp()),
           -- 實收金額和綠界交易編號、付款方式、付款時間是同一份證據：金額有效才一起換，無效就整份留著舊的（Codex 第 5 輪）
           ecpay_trade_no = case when p_amount > 0 then coalesce(nullif(p_ecpay_trade_no, ''), ecpay_trade_no) else ecpay_trade_no end,
           payment_type = case when p_amount > 0 then coalesce(nullif(p_payment_type, ''), payment_type) else payment_type end,
           ecpay_paid_at = case when p_amount > 0 then coalesce(p_paid_at, ecpay_paid_at) else ecpay_paid_at end,
           lease_until = null, last_queried_at = clock_timestamp()
     where id = v_payment.id;
    perform public.settle_confirming_booking(v_booking_id, v_payment.id);
    return jsonb_build_object('result', 'amount_mismatch', 'booking_id', v_booking_id);
  end if;

  select * into v_venue from public.venues where id = v_booking.venue_id for share;
  v_starts_at := (v_booking.date + make_interval(hours => v_booking.start_hour)) at time zone 'Asia/Taipei';

  -- 6. 同一筆預約已經有成立用的成功付款（顧客開兩個分頁各付一次）：這筆照樣入帳、開收據，標成重複付款（F3）
  if exists (
    select 1 from public.payments
     where booking_id = v_booking_id and id <> v_payment.id and status in ('paid', 'refunded') and extra_reason is null
  ) then
    select name into v_name from public.users where id = v_booking.user_id;
    v_now := clock_timestamp();
    v_receipt_no := public.next_receipt_no('R');
    update public.payments
       set status = 'paid', extra_reason = 'duplicate', paid_at = v_now, ecpay_paid_at = p_paid_at,
           ecpay_trade_no = nullif(p_ecpay_trade_no, ''), payment_type = p_payment_type,
           receipt_no = v_receipt_no, receipt_customer_name = v_name, lease_until = null, last_queried_at = v_now,
           -- 以正確金額入帳：之前記過的異常（金額不符、需人工對帳）和舊的實收金額清掉，報表、退款才不會用到舊數字（agy 第 4 輪）
           anomaly = null, anomaly_at = null, received_amount = null
     where id = v_payment.id;
    return jsonb_build_object('result', 'duplicate_paid', 'booking_id', v_booking_id, 'receipt_no', v_receipt_no);
  end if;

  -- 7. 決定預約怎麼處理。時段寫入、清掉別人的過期預約都在拿收據編號之前做完
  v_venue_ok := v_venue.is_active
                and v_booking.start_hour >= v_venue.open_hour
                and v_booking.start_hour + v_booking.hours <= v_venue.close_hour;

  -- 7a. 剛過期、排程還沒處理的待付款（F7）：時段還在自己手上。場地沒問題、還沒開場就直接成立，
  --     不先記一次未付款再扣回（扣回會把蓋掉的「取消太多次」禁約一起洗掉）；不行才照逾時處理，往下走「已失效」
  if v_booking.status = 'pending' and v_booking.expires_at <= clock_timestamp() then
    if not (v_venue_ok and v_starts_at > clock_timestamp()) then
      perform public.expire_booking(v_booking_id);
      select * into v_booking from public.bookings where id = v_booking_id;
    else
      v_check_start := true;
    end if;
  end if;

  if v_booking.status = 'payment_confirming' and v_starts_at <= clock_timestamp()
     and (v_payment.returned_at is null or v_payment.returned_at >= v_booking.expires_at) then
    -- 預約因為別筆「期限內導回」在確認中，這筆是另開分頁、沒在期限內導回的，開場後才入帳：改待退款（017 決定 ③）
    delete from public.booking_slots where booking_id = v_booking_id;
    v_result := 'refund_pending';

  elsif v_booking.status in ('pending', 'payment_confirming') then
    -- 一般情況：時段本來就鎖著（7a 留下來的剛過期待付款也是）
    v_result := 'paid';
    -- 待付款（等收據編號的鎖可能跨過期限和開場）、確認中而這筆不是期限內導回的：拿到收據編號後再確認一次開場
    if v_booking.status = 'pending'
       or (v_booking.status = 'payment_confirming' and (v_payment.returned_at is null or v_payment.returned_at >= v_booking.expires_at)) then
      v_check_start := true;
    end if;

  elsif v_booking.status = 'expired' then
    -- 付款期限過了才付款成功：場次還沒開始、時段還空著（別人的過期保留先清掉）、場地啟用中、在開放時間內才成立
    v_slot_free := false;
    if v_starts_at > clock_timestamp() and v_venue_ok then
      foreach v_stale_id in array v_stale_ids loop
        perform public.expire_booking(v_stale_id);
      end loop;
      begin
        insert into public.booking_slots (venue_id, date, hour, booking_id)
        select v_booking.venue_id, v_booking.date, h, v_booking_id
          from generate_series(v_booking.start_hour, v_booking.start_hour + v_booking.hours - 1) as h;
        v_slot_free := true;
      exception when unique_violation then
        -- 被占走了。占著的如果是「剛剛才過期、還沒鎖到」的待付款，不能就這樣判退款：丟 RETRY_SLOT 讓後端整筆重試
        if exists (
          select 1 from public.booking_slots s join public.bookings o on o.id = s.booking_id
           where s.venue_id = v_booking.venue_id and s.date = v_booking.date
             and s.hour >= v_booking.start_hour and s.hour < v_booking.start_hour + v_booking.hours
             and o.status = 'pending' and o.expires_at <= clock_timestamp()
        ) then
          raise exception 'RETRY_SLOT';
        end if;
        v_slot_free := false;
      end;
      -- 寫時段可能等別人的交易，寫完再確認一次還沒開場
      if v_slot_free and clock_timestamp() >= v_starts_at then
        delete from public.booking_slots where booking_id = v_booking_id;
        v_slot_free := false;
      end if;
    end if;

    if v_slot_free then
      v_undo := true; -- 這筆逾時算過未付款次數，既然付了就還給他（拿到收據編號、最後確認還沒開場之後才扣）
      v_result := 'paid';
      v_check_start := true;
    else
      v_result := 'refund_pending';
    end if;

  elsif v_booking.status = 'cancelled' then
    -- 顧客取消待付款之後，綠界才送來付款成功
    v_result := 'refund_pending';

  else
    -- paid、cancelling、refund_pending 一定有成立用的付款，上面第 6 步已經處理；走到這裡是資料有問題，整筆取消
    raise exception 'INVALID_STATE';
  end if;

  -- 8. 最後才拿收據編號，入帳時間用同一個實際時間
  select name into v_name from public.users where id = v_booking.user_id;
  v_receipt_no := public.next_receipt_no('R');
  v_now := clock_timestamp();

  -- 9. 等收據編號的鎖可能跨過開場：跟開場有關的成立，再確認一次，已經開場就改待退款（Codex 第 3 輪）。
  --    這之後只改已經鎖住的資料，不會再等別人
  if v_result = 'paid' and v_check_start and v_now >= v_starts_at then
    if v_booking.status = 'pending' then
      perform public.expire_booking(v_booking_id); -- 剛過期的待付款：照逾時處理（記次數、釋放時段）
    else
      delete from public.booking_slots where booking_id = v_booking_id;
    end if;
    v_result := 'refund_pending';
    v_undo := false;
  end if;
  if v_result = 'refund_pending' and v_booking.status in ('pending', 'expired')
     and p_paid_at is not null and p_paid_at <= v_booking.expires_at then
    v_undo := true; -- 期限內就付清、只是通知晚到：一樣扣回（015 決定 ①）
  end if;
  if v_undo then
    perform public.undo_unpaid_count(v_booking_id);
  end if;
  update public.payments
     set status = 'paid', paid_at = v_now, ecpay_paid_at = p_paid_at,
         ecpay_trade_no = nullif(p_ecpay_trade_no, ''), payment_type = p_payment_type,
         receipt_no = v_receipt_no, receipt_customer_name = v_name, lease_until = null, last_queried_at = v_now,
           -- 以正確金額入帳：之前記過的異常（金額不符、需人工對帳）和舊的實收金額清掉，報表、退款才不會用到舊數字（agy 第 4 輪）
           anomaly = null, anomaly_at = null, received_amount = null
   where id = v_payment.id;
  if v_result = 'paid' then
    update public.bookings set status = 'paid', paid_at = v_now, confirmed_at = coalesce(confirmed_at, v_now) where id = v_booking_id;
  else
    update public.bookings set status = 'refund_pending', paid_at = v_now where id = v_booking_id;
  end if;

  return jsonb_build_object('result', v_result, 'booking_id', v_booking_id, 'receipt_no', v_receipt_no);
end;
$$;

-- 管理者核實金額不符的付款（F1，Codex 第 2 輪：只標紅不能保證「該退的一定會退」）：
-- 改成已收款、標成要退的款項（extra_reason = amount_mismatch），之後顧客在「付／退款」填帳戶退回綠界實收的金額。
-- 不開付款收據：收據上的金額是預約金額，跟實收對不上。同一個交易寫操作紀錄。
-- 錯誤：FORBIDDEN、NOT_FOUND、INVALID_STATE
create function public.admin_accept_mismatch(p_admin_id bigint, p_payment_id bigint, p_received_amount int, p_ecpay_trade_no text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_booking_id bigint;
  v_payment    public.payments;
begin
  select booking_id into v_booking_id from public.payments where id = p_payment_id;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  perform 1 from public.bookings where id = v_booking_id for update;
  select * into v_payment from public.payments where id = p_payment_id for update;
  perform public.admin_lock(p_admin_id);
  -- 待付款或失敗的都可以（先被標失敗、補查才發現扣了款而且金額不符，Codex 第 3 輪）；
  -- 實收金額、綠界交易編號要跟管理者畫面上核對的一樣，核對後、按下前被別的通知改掉就擋下來，請他重新整理再核對
  if v_payment.status not in ('pending', 'failed') or v_payment.anomaly is distinct from 'amount_mismatch'
     or v_payment.received_amount is null or v_payment.received_amount is distinct from p_received_amount
     or coalesce(v_payment.ecpay_trade_no, '') is distinct from coalesce(p_ecpay_trade_no, '') then
    raise exception 'INVALID_STATE';
  end if;
  update public.payments
     set status = 'paid', extra_reason = 'amount_mismatch', paid_at = clock_timestamp()
   where id = p_payment_id;
  perform public.admin_audit(p_admin_id, 'accept_mismatch', 'payment', p_payment_id,
    jsonb_build_object('status', v_payment.status, 'amount', v_payment.amount, 'received_amount', v_payment.received_amount),
    jsonb_build_object('status', 'paid', 'extra_reason', 'amount_mismatch'));
end;
$$;

-- ═════════════════════════════════════ 取消、退款 ═════════════════════════════════════

-- 今天自己取消了幾筆待付款（C2 規則 7）。跟 008 的差別：重新起算點改看預約真正成立的時間 confirmed_at（F18）。
-- 以前看 paid_at，取消待付款後才收到付款、變成待退款的那筆也有 paid_at，會把今天的次數洗掉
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
           coalesce((select max(x.confirmed_at) from public.bookings x where x.user_id = p_user_id), '-infinity'::timestamptz))
     and not exists (select 1 from public.refunds r where r.booking_id = b.id and r.reason = 'customer_cancel');
$$;

-- 取消預約。跟 008 的差別：
--   * 待付款：鎖完預約再鎖會員，才數今天取消了幾次（F17：兩個分頁同時取消第 4、5 筆，兩邊都只數到 4）
--   * 期限、開場前 15 分鐘用拿到鎖之後的實際時間（F8）
--   * 已付款：退款的付款只找成立用的那筆（重複付款另外退，F3）
create or replace function public.cancel_booking(
  p_user_id bigint, p_booking_id bigint,
  p_bank_code text, p_account_no text, p_account_masked text
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_booking   public.bookings;
  v_payment   public.payments;
  v_refund_id bigint;
  v_until     timestamptz;
  v_now       timestamptz;
begin
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found or v_booking.user_id <> p_user_id then
    raise exception 'NOT_FOUND';
  end if;

  if v_booking.status = 'pending' then
    perform 1 from public.users where id = p_user_id for update;
    v_now := clock_timestamp();
    if v_booking.expires_at <= v_now then
      raise exception 'INVALID_STATE';
    end if;
    update public.bookings
       set status = 'cancelled', cancelled_at = v_now, cancelled_by = 'customer'
     where id = p_booking_id;
    delete from public.booking_slots where booking_id = p_booking_id;

    if public.pending_cancels_today(p_user_id) >= 5 then
      v_until := v_now + interval '3 days';
      update public.users set banned_until = v_until, ban_reason = 'cancel_limit'
       where id = p_user_id and (banned_until is null or banned_until < v_until);
    end if;
    return jsonb_build_object('status', 'cancelled', 'refund_id', null, 'amount', 0);
  end if;

  if v_booking.status <> 'paid' then
    raise exception 'INVALID_STATE';
  end if;

  select * into v_payment from public.payments
   where booking_id = p_booking_id and status = 'paid' and extra_reason is null for update;
  if not found then
    raise exception 'INVALID_STATE';
  end if;

  v_now := clock_timestamp();
  if v_now > public.booking_starts_at(v_booking.date, v_booking.start_hour) - interval '15 minutes' then
    raise exception 'CANCEL_WINDOW_CLOSED';
  end if;
  if p_bank_code is null or p_account_no is null or p_account_masked is null then
    raise exception 'ACCOUNT_REQUIRED';
  end if;
  if not exists (select 1 from public.banks where code = p_bank_code and is_active) then
    raise exception 'INVALID_BANK_ACCOUNT';
  end if;

  update public.bookings
     set status = 'cancelling', cancelled_at = v_now, cancelled_by = 'customer'
   where id = p_booking_id;

  insert into public.refunds (booking_id, payment_id, amount, reason, bank_code, account_no, account_masked)
  values (p_booking_id, v_payment.id, v_payment.amount, 'customer_cancel', p_bank_code, p_account_no, p_account_masked)
  returning id into v_refund_id;

  return jsonb_build_object('status', 'cancelling', 'refund_id', v_refund_id, 'amount', v_payment.amount);
end;
$$;

-- 填退款帳戶、修改帳戶重新申請（預約的退款）。跟 008 只差：付款只找成立用的那筆（F3）
create or replace function public.create_refund(
  p_user_id bigint, p_booking_id bigint,
  p_bank_code text, p_account_no text, p_account_masked text
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_booking   public.bookings;
  v_payment   public.payments;
  v_latest    public.refunds;
  v_reason    text;
  v_refund_id bigint;
begin
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found or v_booking.user_id <> p_user_id then
    raise exception 'NOT_FOUND';
  end if;
  if not exists (select 1 from public.banks where code = p_bank_code and is_active) then
    raise exception 'INVALID_BANK_ACCOUNT';
  end if;
  -- 取消中、待退款的預約，成立用的付款一定是已付款（還沒退完）。先擋掉其他狀態，不用去鎖付款（Codex 第 1 輪 F13）
  if v_booking.status not in ('refund_pending', 'cancelling') then
    raise exception 'INVALID_STATE';
  end if;

  select * into v_payment from public.payments
   where booking_id = p_booking_id and status = 'paid' and extra_reason is null for update;
  if not found then
    raise exception 'INVALID_STATE';
  end if;

  if v_booking.status = 'refund_pending' then
    v_reason := 'late_payment';
    update public.bookings set status = 'cancelling' where id = p_booking_id;
  else
    select * into v_latest from public.refunds
     where payment_id = v_payment.id order by id desc limit 1;
    if not found or v_latest.status <> 'failed' or v_latest.failure_reason not in ('invalid_account', 'retry_limit') then
      raise exception 'INVALID_STATE';
    end if;
    v_reason := v_latest.reason;
  end if;

  begin
    insert into public.refunds (booking_id, payment_id, amount, reason, bank_code, account_no, account_masked)
    values (p_booking_id, v_payment.id, v_payment.amount, v_reason, p_bank_code, p_account_no, p_account_masked)
    returning id into v_refund_id;
  exception when unique_violation then
    raise exception 'INVALID_STATE';
  end;

  return jsonb_build_object('refund_id', v_refund_id, 'amount', v_payment.amount);
end;
$$;

-- 重複付款、核實後的金額不符：填退款帳戶、或退款失敗後修改帳戶重新申請（F3）。
-- 退的是綠界實際收到的金額。可以申請的時候：這筆還沒有退款，或最新一筆失敗、原因是帳號有誤或重轉 3 次都沒轉出去。
-- 回傳 { refund_id, amount }。錯誤：NOT_FOUND、INVALID_STATE、INVALID_BANK_ACCOUNT
create function public.create_extra_refund(
  p_user_id bigint, p_payment_id bigint,
  p_bank_code text, p_account_no text, p_account_masked text
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_booking_id bigint;
  v_booking    public.bookings;
  v_payment    public.payments;
  v_latest     public.refunds;
  v_amount     int;
  v_refund_id  bigint;
begin
  select booking_id into v_booking_id from public.payments where id = p_payment_id;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  select * into v_booking from public.bookings where id = v_booking_id for update;
  if v_booking.user_id <> p_user_id then
    raise exception 'NOT_FOUND';
  end if;
  if not exists (select 1 from public.banks where code = p_bank_code and is_active) then
    raise exception 'INVALID_BANK_ACCOUNT';
  end if;
  select * into v_payment from public.payments where id = p_payment_id for update;
  if v_payment.status <> 'paid' or v_payment.extra_reason is null then
    raise exception 'INVALID_STATE';
  end if;

  select * into v_latest from public.refunds where payment_id = p_payment_id order by id desc limit 1;
  if found and (v_latest.status <> 'failed' or v_latest.failure_reason not in ('invalid_account', 'retry_limit')) then
    raise exception 'INVALID_STATE';
  end if;

  -- 金額不符退管理者核實過的實收金額；重複付款退這筆付款的金額。
  -- 不能用 coalesce(實收, 金額)：先記過一次金額不符、後來又以正確金額入帳成重複付款的，會用到舊的異常金額（Codex 第 3 輪）
  v_amount := case when v_payment.extra_reason = 'amount_mismatch' then v_payment.received_amount else v_payment.amount end;
  if v_amount is null or v_amount <= 0 then
    raise exception 'INVALID_STATE';
  end if;
  begin
    insert into public.refunds (booking_id, payment_id, amount, reason, bank_code, account_no, account_masked)
    values (v_booking_id, p_payment_id, v_amount, 'extra_payment', p_bank_code, p_account_no, p_account_masked)
    returning id into v_refund_id;
  exception when unique_violation then
    raise exception 'INVALID_STATE';
  end;
  return jsonb_build_object('refund_id', v_refund_id, 'amount', v_amount);
end;
$$;

-- 退款成功。跟 008 的差別：
--   * 鎖順序「預約 → 付款 → 退款 →（管理者）→ 收據編號」（F13：以前先鎖退款、先拿收據編號，會跟顧客重送申請互相等）
--   * 拿到鎖之後檢查付款、預約的狀態合法才改（agy 第 2 輪）
--   * 重複付款／金額不符的退款（extra_payment）只改這筆付款，不動預約、不釋放時段（F3）
--   * p_admin_id：後台「重新查詢」查到已轉出時帶管理者編號，同一個交易寫操作紀錄（F12）
-- 回傳 { result, booking_id, receipt_no }，result 是 succeeded 或 already。錯誤：NOT_FOUND、INVALID_STATE、FORBIDDEN
drop function public.complete_refund(bigint, text);

create function public.complete_refund(p_refund_id bigint, p_transfer_ref text, p_admin_id bigint default null)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_booking_id bigint;
  v_payment_id bigint;
  v_booking    public.bookings;
  v_payment    public.payments;
  v_refund     public.refunds;
  v_name       text;
  v_receipt_no text;
  v_now        timestamptz;
begin
  select booking_id, payment_id into v_booking_id, v_payment_id from public.refunds where id = p_refund_id;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  select * into v_booking from public.bookings where id = v_booking_id for update;
  select * into v_payment from public.payments where id = v_payment_id for update;
  select * into v_refund from public.refunds where id = p_refund_id for update;
  if v_refund.status = 'succeeded' then
    return jsonb_build_object('result', 'already', 'booking_id', v_booking_id, 'receipt_no', v_refund.refund_receipt_no);
  end if;
  if v_refund.status not in ('processing', 'confirming') or v_payment.status <> 'paid' then
    raise exception 'INVALID_STATE';
  end if;
  if v_refund.reason <> 'extra_payment' and v_booking.status <> 'cancelling' then
    raise exception 'INVALID_STATE';
  end if;
  if p_admin_id is not null then
    perform public.admin_lock(p_admin_id);
  end if;

  select coalesce(u.name, v_payment.receipt_customer_name) into v_name
    from public.users u where u.id = v_booking.user_id;

  v_now := clock_timestamp();
  update public.payments set status = 'refunded' where id = v_payment_id;
  if v_refund.reason <> 'extra_payment' then
    update public.bookings set status = 'cancelled', cancelled_at = coalesce(cancelled_at, v_now) where id = v_booking_id;
    -- 取消已付款的才有時段；待退款的本來就沒有，刪 0 列
    delete from public.booking_slots where booking_id = v_booking_id;
  end if;
  if p_admin_id is not null then
    perform public.admin_audit(p_admin_id, 'refund_recheck', 'refund', p_refund_id,
      jsonb_build_object('status', v_refund.status), jsonb_build_object('status', 'succeeded'));
  end if;

  v_receipt_no := public.next_receipt_no('F');
  update public.refunds
     set status = 'succeeded', succeeded_at = v_now, transfer_ref = p_transfer_ref,
         refund_receipt_no = v_receipt_no, receipt_customer_name = v_name, last_checked_at = v_now
   where id = p_refund_id;

  return jsonb_build_object('result', 'succeeded', 'booking_id', v_booking_id, 'receipt_no', v_receipt_no);
end;
$$;

-- 退款失敗（銀行回覆帳號有誤）。跟 008 的差別：鎖順序（預約 → 付款 → 退款）、可以帶管理者編號寫操作紀錄（F12、F13）。回傳有沒有改到
drop function public.fail_refund(bigint, text);

create function public.fail_refund(p_refund_id bigint, p_reason text, p_admin_id bigint default null)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_booking_id bigint;
  v_payment_id bigint;
  v_status     text;
begin
  select booking_id, payment_id into v_booking_id, v_payment_id from public.refunds where id = p_refund_id;
  if not found then
    return false;
  end if;
  perform 1 from public.bookings where id = v_booking_id for update;
  perform 1 from public.payments where id = v_payment_id for update;
  select status into v_status from public.refunds where id = p_refund_id for update;
  if v_status not in ('processing', 'confirming') then
    return false;
  end if;
  if p_admin_id is not null then
    perform public.admin_lock(p_admin_id);
  end if;
  update public.refunds set status = 'failed', failure_reason = p_reason, last_checked_at = clock_timestamp() where id = p_refund_id;
  if p_admin_id is not null then
    perform public.admin_audit(p_admin_id, 'refund_recheck', 'refund', p_refund_id,
      jsonb_build_object('status', v_status), jsonb_build_object('status', 'failed', 'failure_reason', p_reason));
  end if;
  return true;
end;
$$;

-- 轉帳逾時：改為確認中。只鎖這一筆退款（不會再去等別的鎖），回傳有沒有改到
drop function public.mark_refund_confirming(bigint);

create function public.mark_refund_confirming(p_refund_id bigint)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.refunds set status = 'confirming', confirming_since = coalesce(confirming_since, clock_timestamp())
   where id = p_refund_id and status = 'processing';
  return found;
end;
$$;

-- 記下這次向銀行查過、還沒有結果（銀行沒回覆）：排程先查最久沒查的（F15）
create function public.touch_refund_check(p_refund_id bigint)
returns void
language sql
set search_path = ''
as $$
  update public.refunds set last_checked_at = clock_timestamp() where id = p_refund_id and status in ('processing', 'confirming');
$$;

-- 查到沒轉出去：自動重轉。跟 008 的差別：鎖順序（預約 → 付款 → 退款，新的一筆寫入時外鍵也要用到預約和付款，F13）、
-- 可以帶管理者編號寫操作紀錄（F12）
drop function public.retry_refund(bigint);

create function public.retry_refund(p_refund_id bigint, p_admin_id bigint default null)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_booking_id bigint;
  v_payment_id bigint;
  v_refund     public.refunds;
  v_retries    int := 0;
  v_row        record;
  v_new_id     bigint;
begin
  select booking_id, payment_id into v_booking_id, v_payment_id from public.refunds where id = p_refund_id;
  if not found then
    raise exception 'INVALID_STATE';
  end if;
  perform 1 from public.bookings where id = v_booking_id for update;
  perform 1 from public.payments where id = v_payment_id for update;
  select * into v_refund from public.refunds where id = p_refund_id for update;
  if v_refund.status <> 'confirming' then
    raise exception 'INVALID_STATE';
  end if;
  if p_admin_id is not null then
    perform public.admin_lock(p_admin_id);
  end if;

  for v_row in
    select failure_reason from public.refunds
     where payment_id = v_payment_id and id < p_refund_id
     order by id desc
  loop
    exit when v_row.failure_reason is distinct from 'not_transferred';
    v_retries := v_retries + 1;
  end loop;

  if v_retries >= 3 then
    update public.refunds set status = 'failed', failure_reason = 'retry_limit', last_checked_at = clock_timestamp() where id = p_refund_id;
    v_new_id := null;
  else
    update public.refunds set status = 'failed', failure_reason = 'not_transferred', last_checked_at = clock_timestamp() where id = p_refund_id;
    insert into public.refunds (booking_id, payment_id, amount, reason, bank_code, account_no, account_masked)
    values (v_booking_id, v_payment_id, v_refund.amount, v_refund.reason,
            v_refund.bank_code, v_refund.account_no, v_refund.account_masked)
    returning id into v_new_id;
  end if;
  if p_admin_id is not null then
    perform public.admin_audit(p_admin_id, 'refund_recheck', 'refund', p_refund_id,
      jsonb_build_object('status', 'confirming'),
      jsonb_build_object('status', 'failed', 'failure_reason', case when v_new_id is null then 'retry_limit' else 'not_transferred' end, 'new_refund_id', v_new_id));
  end if;
  return v_new_id;
end;
$$;

-- ═════════════════════════════════════ 回填後收尾 ═════════════════════════════════════
-- 上面回填了舊版的金額不符、需人工對帳。這些付款不會再被查，預約如果因為它們還在付款確認中，
-- 照「確定沒成立」收尾（期限已過就付款確認逾時、釋放時段；期限還沒到就退回待付款），不會一直卡著（Codex 第 4 輪）
do $$
declare
  r record;
begin
  for r in
    select p.booking_id, min(p.id) as payment_id
      from public.payments p join public.bookings b on b.id = p.booking_id
     where p.anomaly is not null and p.status in ('pending', 'failed') and b.status = 'payment_confirming'
     group by p.booking_id
     order by p.booking_id
  loop
    perform 1 from public.bookings where id = r.booking_id for update;
    perform public.settle_confirming_booking(r.booking_id, r.payment_id);
  end loop;
end
$$;

notify pgrst, 'reload schema';
