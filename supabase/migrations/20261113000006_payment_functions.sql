-- 006 綠界付款的資料庫函式（04 第一章（四）、循序圖 2，功能 C1）
--
--   start_payment          按「前往付款」：檢查還能不能付，建立一筆付款
--   mark_payment_returned  顧客付完被綠界導回、通知還沒到：預約改為付款確認中
--   mark_payment_failed    綠界通知付款失敗：這筆付款記為失敗，預約還是待付款，可以再付
--   mark_paid              綠界通知（或主動查詢）付款成功：入帳、產生付款收據
--
-- 都是「同時檢查、同時寫入」，所以寫成函式在同一個交易裡做完。
-- 權限：002 已經把新建的函式預設成只有 service_role 能執行。

-- ───────────────────────── 產生付款收據編號 ─────────────────────────
-- 格式：R＋日期（台北時間）＋當天第幾張，例如 R20261113-0001。
-- 先取一把「當天收據」的鎖，同一天的收據會排隊產生，不會兩筆拿到同一個號碼；交易結束自動放鎖。
-- 直接「查最大號加 1」不上鎖的話，兩筆付款同時成功會撞號（04 的 11/12 決定）。
create function public.next_receipt_no(p_prefix text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_day  text := to_char(now() at time zone 'Asia/Taipei', 'YYYYMMDD');
  v_head text;
  v_last int;
begin
  v_head := p_prefix || v_day || '-';
  -- 鎖的編號用「前綴＋日期」算出來：R 和 F（退款收據）、不同天，各用各的鎖
  perform pg_advisory_xact_lock(hashtextextended(v_head, 0));

  if p_prefix = 'R' then
    select coalesce(max(substring(receipt_no from length(v_head) + 1)::int), 0) into v_last
      from public.payments where receipt_no like v_head || '%';
  else
    select coalesce(max(substring(refund_receipt_no from length(v_head) + 1)::int), 0) into v_last
      from public.refunds where refund_receipt_no like v_head || '%';
  end if;

  return v_head || lpad((v_last + 1)::text, 4, '0');
end;
$$;

-- ───────────────────────── 前往付款 ─────────────────────────
-- 成功回傳 { payment_id, amount, venue_name, date, start_hour, hours }，後端用來組綠界的表單。
-- 錯誤代碼：NOT_FOUND 不是自己的預約、INVALID_STATE 不是待付款、PAYMENT_WINDOW_CLOSED 送出已滿 13 分鐘
create function public.start_payment(p_user_id bigint, p_booking_id bigint, p_trade_no text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_booking    public.bookings;
  v_venue_name text;
  v_payment_id bigint;
begin
  -- 鎖住這筆預約：同時按兩次「前往付款」會排隊
  select * into v_booking from public.bookings where id = p_booking_id for update;
  -- 別人的預約當成不存在，不讓他知道這個編號有沒有人用（04：別人的資料一律 404）
  if not found or v_booking.user_id <> p_user_id then
    raise exception 'NOT_FOUND';
  end if;
  if v_booking.status <> 'pending' then
    raise exception 'INVALID_STATE';
  end if;
  -- 付款期限是 15 分鐘，第 13 分鐘起不讓人再進綠界：
  -- 留 2 分鐘讓已經在綠界的人刷完卡，減少「時段釋放了才付款成功」的情況（功能清單第 11 題）
  if now() >= v_booking.created_at + interval '13 minutes' or now() >= v_booking.expires_at then
    raise exception 'PAYMENT_WINDOW_CLOSED';
  end if;

  -- 金額從預約帶入，不採用前端傳來的數字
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

-- ───────────────────────── 顧客付完款被導回 ─────────────────────────
-- 瀏覽器帶回來的結果是「付款成功」、但伺服器通知還沒到：預約改為付款確認中，時段繼續鎖住，15 分鐘到了也不釋放。
-- 這裡不會改成已付款：瀏覽器帶回的資料可能被改過，已付款只認伺服器通知或主動查詢。
-- 回傳這筆付款所屬的預約編號（找不到回 null），後端用來把顧客帶到付款結果頁。
create function public.mark_payment_returned(p_trade_no text)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_payment public.payments;
begin
  select * into v_payment from public.payments where merchant_trade_no = p_trade_no for update;
  if not found then
    return null;
  end if;
  -- 通知已經先到了（已付款或失敗）就不用做任何事
  if v_payment.status = 'pending' then
    update public.payments set returned_at = coalesce(returned_at, now()) where id = v_payment.id;
    update public.bookings set status = 'payment_confirming'
     where id = v_payment.booking_id and status = 'pending';
  end if;
  return v_payment.booking_id;
end;
$$;

-- ───────────────────────── 付款失敗 ─────────────────────────
-- 這筆付款記為失敗；預約還是待付款，顧客可以用新的訂單編號再付一次。
create function public.mark_payment_failed(p_trade_no text, p_ecpay_trade_no text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_payment public.payments;
begin
  select * into v_payment from public.payments where merchant_trade_no = p_trade_no for update;
  if not found or v_payment.status <> 'pending' then
    return; -- 找不到，或已經處理過（綠界重送）
  end if;
  update public.payments set status = 'failed', ecpay_trade_no = p_ecpay_trade_no where id = v_payment.id;
  -- 如果預約因為這筆付款進了「付款確認中」，退回待付款；已經過期的話，逾時排程會接手釋放
  update public.bookings set status = 'pending'
   where id = v_payment.booking_id and status = 'payment_confirming';
end;
$$;

-- ───────────────────────── 付款成功：入帳、產生收據 ─────────────────────────
-- 呼叫前後端已經驗過綠界的檢查碼。回傳 { result, booking_id, receipt_no }，result 是：
--   paid             入帳成功，預約成立
--   already_paid     這筆之前就入帳了（綠界重送通知）；什麼都不改，後端照樣回綠界 1|OK
--   refund_pending   錢收到了、收據開了，但預約成立不了（已取消，或逾時後時段被別人訂走），等顧客填退款帳戶
--   amount_mismatch  金額跟資料庫不符：不入帳，後端記為異常、不回 1|OK
--   duplicate        同一筆預約已經有另一筆成功的付款：不入帳，後端記為異常，要人工處理
--   not_found        沒有這個訂單編號
create function public.mark_paid(p_trade_no text, p_amount int, p_ecpay_trade_no text, p_payment_type text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_payment    public.payments;
  v_booking    public.bookings;
  v_name       text;
  v_receipt_no text;
  v_result     text;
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
    -- 付款期限過了才付款成功：時段還空著就讓預約成立，被別人訂走就改為待退款（功能清單第 11 題）
    begin
      insert into public.booking_slots (venue_id, date, hour, booking_id)
      select v_booking.venue_id, v_booking.date, h, v_booking.id
        from generate_series(v_booking.start_hour, v_booking.start_hour + v_booking.hours - 1) as h;

      update public.bookings
         set status = 'paid', paid_at = now(), unpaid_counted = false, triggered_ban = false
       where id = v_booking.id;
      -- 這筆逾時算過未付款次數，既然付了就還給他；如果是它造成禁約，一併解除
      if v_booking.triggered_ban then
        update public.users set banned_until = null, unpaid_count = 2 where id = v_booking.user_id;
      elsif v_booking.unpaid_counted then
        update public.users set unpaid_count = greatest(unpaid_count - 1, 0) where id = v_booking.user_id;
      end if;
      v_result := 'paid';
    exception when unique_violation then
      update public.bookings set status = 'refund_pending', paid_at = now() where id = v_booking.id;
      v_result := 'refund_pending';
    end;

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
