-- 008 取消預約與退款（功能 C2～C4；04 第一章（四）、狀態圖 1～3、循序圖 4）
--
--   cancel_booking          取消：待付款的直接取消、釋放時段；已付款的改為取消中、建立一筆處理中的退款
--   create_refund           待退款的填好帳戶，或退款失敗後修改帳戶：建立一筆新的處理中退款
--   complete_refund         銀行說轉出去了：退款成功、產生退款收據、付款改為已退款、預約改為已取消並釋放時段
--   fail_refund             銀行說帳號有誤：這筆退款失敗，預約停在取消中，等顧客修改帳戶
--   mark_refund_confirming  轉帳逾時、不知道銀行有沒有收到：改為確認中，之後向銀行查詢
--   retry_refund            查詢結果是沒轉出去：舊的記為失敗，用同一個帳戶建立新的一筆（最多自動重轉 3 次）
--   mock_bank_transfers     模擬銀行記下收過的轉帳（真的銀行不在我們的資料庫裡，接真銀行時整張表拿掉）
--
-- 11/26 加上（C2-Q5：一天裡自己取消待付款第 5 次，禁止預約 3 天）：
--   users.ban_reason        禁約的原因：unpaid 未付款 3 次、cancel_limit 取消太多次
--   clear_ban_reason        解除禁約時原因一起清掉（觸發器）
--   pending_cancels_today   今天自己取消了幾筆待付款
--   expire_booking          （改寫 007 的版本）逾時禁約時記下原因 unpaid
--   cancel_booking          待付款的取消是今天第 5 次，就禁約 3 天
--
-- 11/27 改（退款帳號不加密）：
--   refunds.account_no      原本的 account_no_encrypted（bytea，後端加密後才存）改名、改成 text，直接存完整帳號
--   cancel_booking、create_refund 的參數 p_account_encrypted 改成 p_account_no
--
-- 退款帳號不加密（11/27 決定）：後端把完整帳號和遮罩後的帳號一起傳進來，跟退款記錄一起保存 5 年；
-- 畫面、收據、後台、備份只顯示遮罩後的帳號。
-- 帳號位數也由後端檢查（shared/utils/bankAccount.ts，跟畫面同一份規則）；這裡只確認銀行代號存在、還在使用。
-- 權限：002 已經把新建的函式預設成只有 service_role 能執行。

-- ───────────────────────── 退款帳號不加密（11/27 決定） ─────────────────────────
-- 原本 11/12 決定在後端用 AES-256-GCM 加密，金鑰放環境變數。11/27 改成不加密：
-- 銀行那一側怎麼做不是這個專案的重點（做的是預約系統），不要本末倒置。帳號照樣跟退款記錄一起存。
-- 正式資料庫的 refunds 在這支之前一筆都沒有（退款功能還沒上線），改型別不會動到資料；
-- convert_from 是寫給「萬一有資料」的情況：把 bytea 照 UTF-8 轉回文字。
alter table public.refunds rename column account_no_encrypted to account_no;
alter table public.refunds alter column account_no type text using convert_from(account_no, 'UTF8');
comment on column public.refunds.account_no is '完整銀行帳號，不加密（11/27 決定）；跟退款記錄一起保存 5 年，期滿清空，只留 account_masked';

-- ───────────────────────── 模擬銀行的轉帳紀錄 ─────────────────────────
-- ref 是我們送出的轉帳序號（退款編號）：同一個序號只轉一次，重送不會退兩次錢。
-- 不存完整帳號：只存末 3 碼（對照用）和帳號的雜湊值（判斷「這個帳號以前轉過沒有」用）。
-- 轉帳結果由後端看台北富邦 012 的固定測試帳號決定（11/26，server/utils/bank.ts 的 mockBankOutcome）。
create table public.mock_bank_transfers (
  ref          text primary key,
  account_hash text not null,
  account_tail text not null,
  amount       int not null,
  transferred  boolean not null,
  created_at   timestamptz not null default now()
);
create index idx_mock_bank_account on public.mock_bank_transfers (account_hash);
alter table public.mock_bank_transfers enable row level security;
grant all on public.mock_bank_transfers to service_role;

-- ───────────────────────── 共用：場次開始的時間 ─────────────────────────
-- 場次的日期和整點存的是台北時間（04 第一章的慣例），轉成時間點才能跟 now() 比
create function public.booking_starts_at(p_date date, p_start_hour smallint)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select (p_date + make_interval(hours => p_start_hour)) at time zone 'Asia/Taipei';
$$;

-- ───────────────────────── 禁約的原因（11/26 決定，C2-Q5、審查報告 M3） ─────────────────────────
-- 禁約有兩種，登入時顯示的原因不一樣：
--   unpaid        同一個月未付款 3 次，禁約 1 個月（E1，expire_booking）
--   cancel_limit  一天裡自己取消待付款第 5 次，禁約 3 天（C2 規則 7，cancel_booking）
-- 這支 migration 之前就被禁約的人，原因是空的，當成 unpaid。
alter table public.users add column ban_reason text;
alter table public.users add constraint chk_users_ban_reason check (ban_reason is null or ban_reason in ('unpaid', 'cancel_limit'));

-- 解除禁約（banned_until 清空）時，原因一起清掉：晚到的付款解除禁約（mark_paid）、之後管理者提前解除都會走到這裡，
-- 不用每個地方各自記得清
create function public.clear_ban_reason()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.ban_reason := null;
  return new;
end;
$$;
create trigger trg_users_clear_ban_reason
  before update of banned_until on public.users
  for each row when (new.banned_until is null)
  execute function public.clear_ban_reason();

-- 今天自己取消了幾筆「待付款」的預約（C2 規則 7）。
-- 「今天」從台北時間 00:00 算；中間有任何一筆付款成功，就從那之後重新算。
-- 取消已付款的（建了 customer_cancel 退款）不算；取消待付款之後才收到付款、變成待退款的，當初取消的是待付款，照樣算。
create function public.pending_cancels_today(p_user_id bigint)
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
           coalesce((select max(x.paid_at) from public.bookings x where x.user_id = p_user_id), '-infinity'::timestamptz))
     and not exists (select 1 from public.refunds r where r.booking_id = b.id and r.reason = 'customer_cancel');
$$;

-- 逾時禁約記下原因 unpaid。跟 007 版只差兩處：
--   * 禁約時記 ban_reason = 'unpaid'
--   * 正在「取消太多次」的 3 天禁約中，又累計到 3 次未付款：改成未付款禁約 1 個月（不然 3 天一過就沒事了）
create or replace function public.expire_booking(p_booking_id bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_user_id      bigint;
  v_unpaid_count smallint;
  v_banned_until timestamptz;
  v_ban_reason   text;
begin
  update public.bookings
     set status = 'expired', unpaid_counted = true
   where id = p_booking_id and status = 'pending' and expires_at <= now()
  returning user_id into v_user_id;
  if not found then
    return;
  end if;

  delete from public.booking_slots where booking_id = p_booking_id;

  update public.users set unpaid_count = unpaid_count + 1
   where id = v_user_id
  returning unpaid_count, banned_until, ban_reason into v_unpaid_count, v_banned_until, v_ban_reason;

  if v_unpaid_count >= 3 and (v_banned_until is null or v_banned_until <= now() or v_ban_reason = 'cancel_limit') then
    update public.users set banned_until = now() + interval '1 month', ban_reason = 'unpaid' where id = v_user_id;
    update public.bookings set triggered_ban = true where id = p_booking_id;
  end if;
end;
$$;

-- ───────────────────────── 取消預約 ─────────────────────────
-- 一律整筆取消（C2-Q2）。回傳 { status, refund_id, amount }：
--   status = 'cancelled'   待付款的取消了，時段已釋放，沒有退款
--   status = 'cancelling'  已付款的取消了，建立了一筆處理中的退款（refund_id），時段等退款成功才釋放
-- 錯誤代碼：
--   NOT_FOUND             不是自己的預約
--   INVALID_STATE         現在的狀態不能取消（付款確認中、取消中、已取消、已失效…，或待付款但期限已過）
--   CANCEL_WINDOW_CLOSED  已付款，但距離開場不到 15 分鐘
--   ACCOUNT_REQUIRED      已付款的要帶退款帳戶
--   INVALID_BANK_ACCOUNT  查無這個銀行代號
create function public.cancel_booking(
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
begin
  -- 鎖住這筆預約：按兩次「確認取消」會排隊，第二次看到的已經是取消中
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found or v_booking.user_id <> p_user_id then
    raise exception 'NOT_FOUND';
  end if;

  -- 待付款：直接取消、釋放時段；不退款、不算未付款次數（C2 R1）
  if v_booking.status = 'pending' then
    -- 期限已過、排程還沒處理的，畫面上已經是已失效，不能再取消（C2-Q4）
    if v_booking.expires_at <= now() then
      raise exception 'INVALID_STATE';
    end if;
    update public.bookings
       set status = 'cancelled', cancelled_at = now(), cancelled_by = 'customer'
     where id = p_booking_id;
    delete from public.booking_slots where booking_id = p_booking_id;

    -- 今天第 5 次自己取消待付款：禁止預約 3 天（C2 規則 7，11/26 決定）。
    -- 已經在禁約中、而且到期日比較晚（例如未付款禁約 1 個月），就不動，到期日只會延後、不會縮短
    if public.pending_cancels_today(p_user_id) >= 5 then
      v_until := now() + interval '3 days';
      update public.users set banned_until = v_until, ban_reason = 'cancel_limit'
       where id = p_user_id and (banned_until is null or banned_until < v_until);
    end if;
    return jsonb_build_object('status', 'cancelled', 'refund_id', null, 'amount', 0);
  end if;

  if v_booking.status <> 'paid' then
    raise exception 'INVALID_STATE';
  end if;

  -- 已付款：開場前 15 分鐘以前才能取消（剛好 15 分鐘整還可以，跟預約的期限一樣）
  if now() > public.booking_starts_at(v_booking.date, v_booking.start_hour) - interval '15 minutes' then
    raise exception 'CANCEL_WINDOW_CLOSED';
  end if;
  if p_bank_code is null or p_account_no is null or p_account_masked is null then
    raise exception 'ACCOUNT_REQUIRED';
  end if;
  if not exists (select 1 from public.banks where code = p_bank_code and is_active) then
    raise exception 'INVALID_BANK_ACCOUNT';
  end if;

  -- 退款金額等於實付金額，從付款記錄帶，不採用前端傳來的數字（C2 R3）
  select * into v_payment from public.payments
   where booking_id = p_booking_id and status = 'paid' for update;
  if not found then
    raise exception 'INVALID_STATE';
  end if;

  update public.bookings
     set status = 'cancelling', cancelled_at = now(), cancelled_by = 'customer'
   where id = p_booking_id;

  insert into public.refunds (booking_id, payment_id, amount, reason, bank_code, account_no, account_masked)
  values (p_booking_id, v_payment.id, v_payment.amount, 'customer_cancel', p_bank_code, p_account_no, p_account_masked)
  returning id into v_refund_id;

  return jsonb_build_object('status', 'cancelling', 'refund_id', v_refund_id, 'amount', v_payment.amount);
end;
$$;

-- ───────────────────────── 填退款帳戶、修改帳戶重新申請 ─────────────────────────
-- 兩種情況可以用：
--   待退款（錢收了、預約沒成立）       → 預約改為取消中，建立 late_payment 退款（C4 R6）
--   取消中，最新一筆退款失敗，原因是帳號有誤或重轉 3 次都沒轉出去 → 新增一筆，原因跟上一筆一樣，失敗那筆留著（C4 R2）
-- 回傳 { refund_id, amount }。錯誤代碼：NOT_FOUND、INVALID_STATE、INVALID_BANK_ACCOUNT
create function public.create_refund(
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

  select * into v_payment from public.payments
   where booking_id = p_booking_id and status = 'paid' for update;
  if not found then
    raise exception 'INVALID_STATE';
  end if;

  if v_booking.status = 'refund_pending' then
    v_reason := 'late_payment';
    update public.bookings set status = 'cancelling' where id = p_booking_id;
  elsif v_booking.status = 'cancelling' then
    select * into v_latest from public.refunds
     where payment_id = v_payment.id order by id desc limit 1;
    -- 還在處理、確認中，或系統正在自動重轉（not_transferred）：顧客不用動作
    if not found or v_latest.status <> 'failed' or v_latest.failure_reason not in ('invalid_account', 'retry_limit') then
      raise exception 'INVALID_STATE';
    end if;
    v_reason := v_latest.reason;
  else
    raise exception 'INVALID_STATE';
  end if;

  -- 同一筆付款同時只能有一筆還沒失敗的退款（uq_refund_active），就算同時送出兩次也只會建一筆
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

-- ───────────────────────── 退款成功 ─────────────────────────
-- 在同一個交易裡：退款改為成功、產生退款收據編號、付款改為已退款、預約改為已取消、有時段就釋放（C4 R1）。
-- 回傳 { result, booking_id, receipt_no }，result 是 succeeded，或 already（之前就成功了，例如查詢和轉帳的結果都回來了）。
-- 錯誤代碼：NOT_FOUND、INVALID_STATE（已經失敗的退款不能再改成成功）
create function public.complete_refund(p_refund_id bigint, p_transfer_ref text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_refund     public.refunds;
  v_name       text;
  v_receipt_no text;
begin
  select * into v_refund from public.refunds where id = p_refund_id for update;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  if v_refund.status = 'succeeded' then
    return jsonb_build_object('result', 'already', 'booking_id', v_refund.booking_id, 'receipt_no', v_refund.refund_receipt_no);
  end if;
  if v_refund.status not in ('processing', 'confirming') then
    raise exception 'INVALID_STATE';
  end if;

  -- 收據上的姓名：開收據當下的姓名；帳號已經刪除、姓名清空的，用付款收據上的姓名
  select coalesce(u.name, p.receipt_customer_name) into v_name
    from public.payments p
    join public.bookings b on b.id = p.booking_id
    join public.users u on u.id = b.user_id
   where p.id = v_refund.payment_id;

  v_receipt_no := public.next_receipt_no('F');

  update public.refunds
     set status = 'succeeded', succeeded_at = now(), transfer_ref = p_transfer_ref,
         refund_receipt_no = v_receipt_no, receipt_customer_name = v_name
   where id = p_refund_id;

  update public.payments set status = 'refunded' where id = v_refund.payment_id;

  update public.bookings
     set status = 'cancelled', cancelled_at = coalesce(cancelled_at, now())
   where id = v_refund.booking_id;
  -- 取消已付款的才有時段；待退款的本來就沒有，刪 0 列
  delete from public.booking_slots where booking_id = v_refund.booking_id;

  return jsonb_build_object('result', 'succeeded', 'booking_id', v_refund.booking_id, 'receipt_no', v_receipt_no);
end;
$$;

-- ───────────────────────── 退款失敗（銀行回覆帳號有誤） ─────────────────────────
-- 不產生收據、不釋放時段，預約停在取消中，等顧客修改帳戶（C4 R2）。已經有結果的退款不動。
create function public.fail_refund(p_refund_id bigint, p_reason text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  update public.refunds set status = 'failed', failure_reason = p_reason
   where id = p_refund_id and status in ('processing', 'confirming');
end;
$$;

-- ───────────────────────── 轉帳逾時：改為確認中 ─────────────────────────
create function public.mark_refund_confirming(p_refund_id bigint)
returns void
language plpgsql
set search_path = ''
as $$
begin
  update public.refunds set status = 'confirming', confirming_since = coalesce(confirming_since, now())
   where id = p_refund_id and status = 'processing';
end;
$$;

-- ───────────────────────── 查到沒轉出去：自動重轉 ─────────────────────────
-- 舊的那筆記為失敗（not_transferred），用同一個帳戶建立新的一筆處理中，回傳新的退款編號。
-- 這筆之前已經連續自動重轉 3 次（往前數連續幾筆 not_transferred），就不再重轉：記為 retry_limit、回傳 null，
-- 等顧客修改帳戶（04 狀態圖 3、C4-Q2）。
-- 錯誤代碼：INVALID_STATE（不是確認中：可能已經有結果了，不能重轉，不然會退兩次）
create function public.retry_refund(p_refund_id bigint)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_refund  public.refunds;
  v_retries int := 0;
  v_row     record;
  v_new_id  bigint;
begin
  select * into v_refund from public.refunds where id = p_refund_id for update;
  if not found or v_refund.status <> 'confirming' then
    raise exception 'INVALID_STATE';
  end if;

  -- 往前數：同一筆付款、這筆之前，連續幾筆是「沒轉出去」（中間遇到別的結果就停）
  for v_row in
    select failure_reason from public.refunds
     where payment_id = v_refund.payment_id and id < v_refund.id   -- 編號是遞增的，比這筆小的就是比較早建的
     order by id desc
  loop
    exit when v_row.failure_reason is distinct from 'not_transferred';
    v_retries := v_retries + 1;
  end loop;

  if v_retries >= 3 then
    update public.refunds set status = 'failed', failure_reason = 'retry_limit' where id = p_refund_id;
    return null;
  end if;

  -- 先把舊的改成失敗，部分唯一索引（同一筆付款只能有一筆沒失敗的）才放得進新的
  update public.refunds set status = 'failed', failure_reason = 'not_transferred' where id = p_refund_id;
  insert into public.refunds (booking_id, payment_id, amount, reason, bank_code, account_no, account_masked)
  values (v_refund.booking_id, v_refund.payment_id, v_refund.amount, v_refund.reason,
          v_refund.bank_code, v_refund.account_no, v_refund.account_masked)
  returning id into v_new_id;
  return v_new_id;
end;
$$;
