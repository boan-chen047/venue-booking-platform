-- 010 排程要用的兩支資料庫函式（第 8 週，11/27 你同意的排程方案）
--
-- 1. expire_confirming_booking：付款確認中滿 40 分鐘，最後一次向綠界查詢還是沒付款 → 預約失效、釋放時段。
--    跟 expire_booking 不同的地方：不算未付款次數（unpaid_counted 維持 false），因為綠界導回時說付款成功、
--    查詢卻說沒付，是綠界前後不一致，不是顧客不付款（04 第一章（四）的 11/13 決定，功能清單第 18 題）。
--    付款記錄留在待付款；後台付款記錄用「有導回時間、付款還是待付款、預約已失效」判斷要標紅，不另外加欄位。
--    由排程 API（/api/cron/tick）在查完第 3 次之後呼叫。
--
-- 2. expire_user_bookings：送出預約前，先把這個人自己過期的待付款照逾時處理（記次數、到 3 次就禁約）。
--    發現的經過：create_booking 只會處理「占著同一個時段」的過期待付款。有人連續 3 次訂冷門時段都不付款、
--    又沒人去訂那幾個時段，這 3 筆就一直停在待付款，次數一直是 0，永遠不會被禁約。
--    照 02「逾時以時間為準，不以排程有沒有跑到為準」補上。
--    為什麼不寫進 create_booking：create_booking 發現禁約時會 raise BANNED，整個交易會取消，
--    剛記上的次數和禁約也跟著不見。所以後端在呼叫 create_booking 之前，先單獨呼叫這支（自己的交易，會寫進去）。
--
-- 權限：002 已經把新建的函式預設成只有 service_role 能執行。

-- ───────────────────────── 1. 付款確認中滿 40 分鐘收尾 ─────────────────────────
-- 回傳 true 表示這次有改；預約已經不是付款確認中（例如通知剛好到了、已付款）就什麼都不做，回傳 false。
create function public.expire_confirming_booking(p_booking_id bigint)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.bookings
     set status = 'expired'
   where id = p_booking_id and status = 'payment_confirming';
  if not found then
    return false;
  end if;

  delete from public.booking_slots where booking_id = p_booking_id;
  return true;
end;
$$;

-- ───────────────────────── 2. 送出預約前，先處理自己過期的待付款 ─────────────────────────
-- 回傳這次處理了幾筆。跟每分鐘的排程用同一個 expire_booking，次數和禁約的規則只有一份。
create function public.expire_user_bookings(p_user_id bigint)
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
     where user_id = p_user_id and status = 'pending' and expires_at <= now()
     order by expires_at
       for update skip locked
  loop
    perform public.expire_booking(v_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
