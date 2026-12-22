-- 刪除帳號前「還沒處理完的項目」修正兩個錯（A2 規則 1，12/22 專案檢查找到的）：
--   1 退款失敗過、後來成功的（帳號有誤改好了，或沒轉出去、系統自動重轉），一直被當成退款失敗：
--     顧客永遠不能刪帳號，已經申請的滿 30 天也不會清空。原因是先排除成功的退款才取最新一筆，拿到更早失敗的那筆。
--     改成：同一筆付款後面還有新的退款，舊的就不看
--   2 重複付款（和金額不符經核實的）顧客還沒填退款帳戶時沒有算進去，可以直接刪帳號，30 天後錢就退不出去。
--     改成：收了要退、還沒退完的付款，還沒有退款記錄時當成待退款
-- 只重新定義 account_open_items，回傳的格式、執行權限都不變；申請刪除（request_account_deletion）、
-- 每天的清空（purge_deleted_accounts）、後台會員資料都呼叫它，不用跟著改。資料表和資料不動。
-- 不用配合部署：套用後現在的網站馬上照新的規則。

-- 還沒處理完的預約和退款。回傳 jsonb 陣列，每筆預約最多一個：booking_id、venue_name、date、start_hour、state
-- state：pending 待付款、payment_confirming 付款確認中、paid 已付款（場次還沒結束）、refund_pending 待退款、
--        refund_processing 退款處理中、refund_confirming 退款確認中、refund_failed 退款失敗
-- 已經過了期限、排程還沒處理的待付款不算（逾時以時間為準）
create or replace function public.account_open_items(p_user_id bigint)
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
             else coalesce(
               -- 每筆付款只看最新的退款：失敗後重新送出的會有新的一筆，最新的成功了就是退完了
               (select 'refund_' || r.status from public.refunds r
                 where r.booking_id = b.id and r.status <> 'succeeded'
                   and not exists (select 1 from public.refunds n where n.payment_id = r.payment_id and n.id > r.id)
                 order by r.id desc limit 1),
               -- 收了要退的款項（重複付款、金額不符經核實），還沒填退款帳戶。退完的付款狀態是 refunded，不會算到
               (select 'refund_pending' from public.payments p
                 where p.booking_id = b.id and p.status = 'paid' and p.extra_reason is not null
                 limit 1))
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
