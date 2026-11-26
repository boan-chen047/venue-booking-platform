-- 009 期限過了才收到付款，一律照「晚到的付款」規則處理（11/27，決策紀錄 Q12）
--
-- 發現的經過：11/27 查「為什麼過了 15 分鐘還停在待付款」。逾時排程還沒做（第 8 週 E1），
-- 資料庫裡期限過了的預約一直是 pending；畫面以時間為準顯示已失效，但已經開著的綠界付款頁還是付得了。
-- 這時綠界送來付款成功，007 版的 mark_paid 看到 pending 就直接改成已付款，跳過 007 寫好的「期限過了才付款」規則。
--
-- 只改 mark_paid：從 007 整支複製過來，在讀到預約之後加 4 行（標了「009」的那段），其他都沒動。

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

  -- 009（11/27，Q12）：期限已過、排程還沒改成已失效的待付款，先照逾時處理（記未付款、刪時段），
  -- 再走下面「期限過了才付款」那段：場次已開始、時段被訂走或暫停開放 → 待退款；不然重新占時段、扣回未付款次數。
  -- 不補的話，這種付款會被當成一般付款直接改成已付款，連場次已經開始的也一樣。
  -- 排程每分鐘才跑一次，排程做好之後中間還是有空檔，所以兩邊都要有。
  if v_booking.status = 'pending' and v_booking.expires_at <= now() then
    perform public.expire_booking(v_booking.id);
    select * into v_booking from public.bookings where id = v_booking.id;
  end if;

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
