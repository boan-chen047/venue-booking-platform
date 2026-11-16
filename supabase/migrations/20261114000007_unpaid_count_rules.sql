-- 007 未付款次數與晚到的付款：照 11/13 的決定改（功能清單第 13、15 題，04 第一章（四））
--
--   expire_booking        禁約時次數不歸零；已經在禁約中就不重設到期日
--   mark_paid             晚到的付款：場次已經開始就不讓預約成立，改為待退款；
--                         扣回未付款次數改成「同一個月才減 1、扣回後少於 3 次才解除禁約」
--   reset_unpaid_counts   每月 1 日把所有人的未付款次數歸零（新增；排程還沒開，之後由 pg_cron 呼叫）
--
-- 005、006 已經套到資料庫，不能回頭改那兩個檔，所以在這裡用 create or replace 換掉同名的函式。
-- 函式的參數和回傳都沒變，後端程式不用改。

-- ───────────────────────── 釋放一筆逾時的待付款預約 ─────────────────────────
-- 跟 005 的差別只有最後一段：
--   * 禁約時不把次數歸零。禁約 1 個月一定會跨過某個月的 1 日，期滿時次數本來就歸零了；
--     禁約當下再歸零一次，晚到的付款要扣回時就不知道原本是幾次。
--   * 已經在禁約中的人又逾時一筆（禁約前送出的另一筆待付款）：只加次數，不重設到期日，也不記 triggered_ban。
create or replace function public.expire_booking(p_booking_id bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_user_id      bigint;
  v_unpaid_count smallint;
  v_banned_until timestamptz;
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

  -- 未付款次數加 1
  update public.users set unpaid_count = unpaid_count + 1
   where id = v_user_id
  returning unpaid_count, banned_until into v_unpaid_count, v_banned_until;

  -- 到 3 次、而且現在不在禁約中：禁約 1 個月，並記下是這筆預約造成的（E1）
  if v_unpaid_count >= 3 and (v_banned_until is null or v_banned_until <= now()) then
    update public.users set banned_until = now() + interval '1 month' where id = v_user_id;
    update public.bookings set triggered_ban = true where id = p_booking_id;
  end if;
end;
$$;

-- ───────────────────────── 每月 1 日未付款次數歸零 ─────────────────────────
-- 回傳歸零了幾個人。只動次數不是 0 的列，不會每個月把整張表都改一次。
-- 排程（pg_cron）還沒開；開了之後每月 1 日 00:00（台北時間）呼叫這支。
create function public.reset_unpaid_counts()
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_count int;
begin
  update public.users set unpaid_count = 0 where unpaid_count <> 0;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ───────────────────────── 付款成功：入帳、產生收據 ─────────────────────────
-- 跟 006 的差別只在「預約已失效」那一段，其他照舊。回傳的 result 一樣是：
--   paid、already_paid、refund_pending、amount_mismatch、duplicate、not_found（說明見 006）
create or replace function public.mark_paid(p_trade_no text, p_amount int, p_ecpay_trade_no text, p_payment_type text)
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
  v_unpaid_count smallint;
begin
  select * into v_payment from public.payments where merchant_trade_no = p_trade_no for update;
  if not found then
    return jsonb_build_object('result', 'not_found');
  end if;
  if v_payment.status in ('paid', 'refunded') then
    return jsonb_build_object('result', 'already_paid', 'booking_id', v_payment.booking_id, 'receipt_no', v_payment.receipt_no);
  end if;

  select * into v_booking from public.bookings where id = v_payment.booking_id for update;

  -- 綠界說收了多少，要跟預約的金額一樣。不一樣代表資料被改過或程式有錯，不能當成已付款（C1）
  if p_amount is distinct from v_booking.amount then
    return jsonb_build_object('result', 'amount_mismatch', 'booking_id', v_booking.id);
  end if;

  -- 這筆預約已經有別的付款成功了（顧客開了兩個綠界分頁各付一次）
  if exists (select 1 from public.payments where booking_id = v_booking.id and id <> v_payment.id and status in ('paid', 'refunded')) then
    return jsonb_build_object('result', 'duplicate', 'booking_id', v_booking.id);
  end if;

  -- 錢確實收到了：不管預約最後成不成立，這筆付款都是已付款，也都要開收據。
  -- 收據上的姓名在這一刻存下來，之後改名或刪除帳號都不變（A1-Q4）。
  select name into v_name from public.users where id = v_booking.user_id;
  v_receipt_no := public.next_receipt_no('R');
  update public.payments
     set status = 'paid', paid_at = now(), ecpay_trade_no = p_ecpay_trade_no, payment_type = p_payment_type,
         receipt_no = v_receipt_no, receipt_customer_name = v_name
   where id = v_payment.id;

  if v_booking.status in ('pending', 'payment_confirming') then
    -- 一般情況：時段本來就鎖著
    update public.bookings set status = 'paid', paid_at = now() where id = v_booking.id;
    v_result := 'paid';

  elsif v_booking.status = 'expired' then
    -- 付款期限過了才付款成功。三個條件都符合才讓預約成立，否則改為待退款（功能清單第 11、15 題）：
    --   場次還沒開始、時段沒被別人訂走、沒被暫停開放
    -- 場次開始的那一刻：台北時間 date 的 start_hour 點
    v_starts_at := (v_booking.date + make_interval(hours => v_booking.start_hour)) at time zone 'Asia/Taipei';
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
      update public.bookings
         set status = 'paid', paid_at = now(), unpaid_counted = false, triggered_ban = false
       where id = v_booking.id;

      -- 這筆逾時算過未付款次數，既然付了就還給他。
      -- 逾時和現在是同一個月（台北時間）才減 1：上個月的次數在 1 日已經歸零，不能扣到這個月的。
      if v_booking.unpaid_counted
         and to_char(v_booking.expires_at at time zone 'Asia/Taipei', 'YYYY-MM') = to_char(now() at time zone 'Asia/Taipei', 'YYYY-MM') then
        update public.users set unpaid_count = greatest(unpaid_count - 1, 0)
         where id = v_booking.user_id
        returning unpaid_count into v_unpaid_count;
      else
        select unpaid_count into v_unpaid_count from public.users where id = v_booking.user_id;
      end if;

      -- 是這筆造成禁約的，而且扣回後少於 3 次，才解除禁約。
      -- 禁約期間又逾時一筆的人，扣回後還是 3 次沒付款，不解除。
      if v_booking.triggered_ban and v_unpaid_count < 3 then
        update public.users set banned_until = null where id = v_booking.user_id;
      end if;
      v_result := 'paid';
    else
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
