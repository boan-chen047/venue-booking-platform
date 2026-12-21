-- 025 後台公告：發布、修改、刪除、調整順序（D5）（12/21）
--
-- 一、排序改成手動（12/21 使用者決定，取代 D5-Q1 的「依開始日由新到舊」）：
--   加 sort_order，數字小的排前面；首頁照這個順序，取顯示期間內的前 3 則。
--   原本的公告照舊規則（開始日由新到舊）編好號，上線後首頁看到的順序不變。
--   新發布的排在最前面；「往前」「往後」跟旁邊那一則對調（跟場地照片一樣，不做拖拉）。
--   已經結束的公告不會再出現在首頁，不參加排序：只在還沒結束的公告之間對調。
--
-- 二、四支後台函式，跟 017 一樣在同一個交易裡：確認是管理者 → 檢查 → 寫入 → 記操作紀錄（E3）。
--   admin_create_announcement  發布
--   admin_update_announcement  修改內容、備註、顯示期間；什麼都沒變不寫、不記
--   admin_delete_announcement  刪除
--   admin_move_announcement    往前（-1）、往後（+1）
--   操作紀錄的 action：announcement.create、announcement.update、announcement.delete、announcement.move；
--   target_type 是 announcement。before／after 放 title（內容）、note（備註）、start_date、end_date（台灣日期），
--   調整順序放 title 和 order（還沒結束的公告裡第幾則）。
--
-- 顯示期間用台灣日期：開始日 00:00 出現，結束日 23:59 還在，隔天 00:00 消失（D5 R1）。
-- 結束日必填、不能早於開始日（D5-Q1）；開始日、結束日可以同一天。
-- 鎖：先鎖操作人（admin_lock），再鎖公告表（share row exclusive：同一時間只有一個動作在改公告，查詢不受影響），
--     對調順序時才不會兩位管理者同時讀到舊的順序。

-- ═════════════════════════════════════ 一、排序 ═════════════════════════════════════

alter table public.announcements add column sort_order int;

update public.announcements a
   set sort_order = o.n
  from (select id, row_number() over (order by starts_at desc, id desc) as n from public.announcements) o
 where a.id = o.id;

alter table public.announcements alter column sort_order set not null;
-- 不是從後台發的（範例資料 seed.sql、測試直接寫入）沒帶就是 0；一樣的時候照編號排
alter table public.announcements alter column sort_order set default 0;

-- ═════════════════════════════════════ 二、後台函式 ═════════════════════════════════════

-- 共用：檢查內容、備註、日期，丟 VALIDATION_FAILED（detail 是欄位名）
create function public.announcement_check(p_title text, p_note text, p_start_date date, p_end_date date)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if btrim(coalesce(p_title, '')) = '' or char_length(btrim(p_title)) > 100 then
    raise exception 'VALIDATION_FAILED' using detail = 'title';
  end if;
  if char_length(coalesce(p_note, '')) > 500 then
    raise exception 'VALIDATION_FAILED' using detail = 'note';
  end if;
  if p_start_date is null then
    raise exception 'VALIDATION_FAILED' using detail = 'start_date';
  end if;
  if p_end_date is null or p_end_date < p_start_date then
    raise exception 'VALIDATION_FAILED' using detail = 'end_date';
  end if;
end;
$$;

-- 共用：台灣日期 → 顯示期間的開始、結束時間（結束日隔天 00:00）
create function public.taipei_day_start(p_date date)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select p_date::timestamp at time zone 'Asia/Taipei';
$$;

-- 共用：公告這一列 → 操作紀錄的內容。結束日是「最後一個還顯示的台灣日期」
create function public.announcement_audit_row(p_row public.announcements)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'title', p_row.title,
    'note', p_row.content,
    'start_date', (p_row.starts_at at time zone 'Asia/Taipei')::date::text,
    'end_date', ((p_row.ends_at - interval '1 microsecond') at time zone 'Asia/Taipei')::date::text);
$$;

-- 發布（D5）。排在最前面。回傳 { ok, id }
create function public.admin_create_announcement(p_admin_id bigint, p_title text, p_note text, p_start_date date, p_end_date date)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_row public.announcements;
begin
  perform public.announcement_check(p_title, p_note, p_start_date, p_end_date);
  perform public.admin_lock(p_admin_id);
  lock table public.announcements in share row exclusive mode;

  insert into public.announcements (title, content, starts_at, ends_at, created_by, sort_order)
  values (btrim(p_title), btrim(coalesce(p_note, '')),
          public.taipei_day_start(p_start_date), public.taipei_day_start(p_end_date + 1), p_admin_id,
          coalesce((select min(sort_order) from public.announcements), 1) - 1)
  returning * into v_row;

  perform public.admin_audit(p_admin_id, 'announcement.create', 'announcement', v_row.id, null, public.announcement_audit_row(v_row));
  return jsonb_build_object('ok', true, 'id', v_row.id);
end;
$$;

-- 修改（D5）。四個欄位都要帶（畫面送的是整張表單）；操作紀錄只放改了的欄位。回傳 { ok, changed }
create function public.admin_update_announcement(p_admin_id bigint, p_id bigint, p_title text, p_note text, p_start_date date, p_end_date date)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_old    public.announcements;
  v_new    public.announcements;
  v_before jsonb;
  v_after  jsonb;
  k        text;
  v_b      jsonb := '{}';
  v_a      jsonb := '{}';
begin
  perform public.announcement_check(p_title, p_note, p_start_date, p_end_date);
  perform public.admin_lock(p_admin_id);
  lock table public.announcements in share row exclusive mode;
  select * into v_old from public.announcements where id = p_id;
  if not found then raise exception 'NOT_FOUND'; end if;

  v_before := public.announcement_audit_row(v_old);
  v_new := v_old;
  v_new.title := btrim(p_title);
  v_new.content := btrim(coalesce(p_note, ''));
  -- 日期沒改就不動原本的時間（舊公告的結束時間不一定在 00:00，不然只改內容也會被改成整天）
  if v_before->>'start_date' is distinct from p_start_date::text then
    v_new.starts_at := public.taipei_day_start(p_start_date);
  end if;
  if v_before->>'end_date' is distinct from p_end_date::text then
    v_new.ends_at := public.taipei_day_start(p_end_date + 1);
  end if;
  -- 只改了其中一個日期時，另一個保留原本的時間，還是要符合 ends_at > starts_at
  if v_new.ends_at <= v_new.starts_at then
    raise exception 'VALIDATION_FAILED' using detail = 'end_date';
  end if;
  v_after := public.announcement_audit_row(v_new);

  for k in select jsonb_object_keys(v_after) loop
    if v_before->k is distinct from v_after->k then
      v_b := v_b || jsonb_build_object(k, v_before->k);
      v_a := v_a || jsonb_build_object(k, v_after->k);
    end if;
  end loop;
  if v_a = '{}' then
    return jsonb_build_object('ok', true, 'changed', false);
  end if;
  -- 操作紀錄看得出是哪一則：沒改內容也放上內容
  if not v_a ? 'title' then
    v_b := v_b || jsonb_build_object('title', v_old.title);
    v_a := v_a || jsonb_build_object('title', v_old.title);
  end if;

  update public.announcements
     set title = v_new.title, content = v_new.content, starts_at = v_new.starts_at, ends_at = v_new.ends_at
   where id = p_id;
  perform public.admin_audit(p_admin_id, 'announcement.update', 'announcement', p_id, v_b, v_a);
  return jsonb_build_object('ok', true, 'changed', true);
end;
$$;

-- 刪除（D5）。哪種狀態都可以刪。回傳 { ok }
create function public.admin_delete_announcement(p_admin_id bigint, p_id bigint)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_old public.announcements;
begin
  perform public.admin_lock(p_admin_id);
  lock table public.announcements in share row exclusive mode;
  delete from public.announcements where id = p_id returning * into v_old;
  if not found then raise exception 'NOT_FOUND'; end if;

  perform public.admin_audit(p_admin_id, 'announcement.delete', 'announcement', p_id, public.announcement_audit_row(v_old), null);
  return jsonb_build_object('ok', true);
end;
$$;

-- 調整順序（D5，12/21）。p_offset：-1 往前、+1 往後，跟還沒結束的公告裡旁邊那一則對調。
-- 已經結束的 → INVALID_STATE；第一則往前、最後一則往後 → VALIDATION_FAILED（detail = 'position'）。回傳 { ok }
create function public.admin_move_announcement(p_admin_id bigint, p_id bigint, p_offset int)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_ids   bigint[];
  v_from  int;
  v_to    int;
  v_me    public.announcements;
  v_other public.announcements;
begin
  if p_offset is null or p_offset not in (-1, 1) then raise exception 'VALIDATION_FAILED' using detail = 'position'; end if;
  perform public.admin_lock(p_admin_id);
  lock table public.announcements in share row exclusive mode;

  select * into v_me from public.announcements where id = p_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_me.ends_at <= now() then raise exception 'INVALID_STATE'; end if;

  select array_agg(id order by sort_order, id) into v_ids from public.announcements where ends_at > now();
  v_from := array_position(v_ids, p_id);
  v_to := v_from + p_offset;
  if v_to < 1 or v_to > cardinality(v_ids) then raise exception 'VALIDATION_FAILED' using detail = 'position'; end if;
  select * into v_other from public.announcements where id = v_ids[v_to];

  -- 兩則的 sort_order 一樣時（舊資料、手動改過）對調不會有效果，先把還沒結束的重新編號
  if v_me.sort_order = v_other.sort_order then
    update public.announcements a set sort_order = o.n
      from unnest(v_ids) with ordinality as o(id, n)
     where a.id = o.id;
    select * into v_me from public.announcements where id = p_id;
    select * into v_other from public.announcements where id = v_ids[v_to];
  end if;

  update public.announcements set sort_order = v_other.sort_order where id = v_me.id;
  update public.announcements set sort_order = v_me.sort_order where id = v_other.id;
  perform public.admin_audit(p_admin_id, 'announcement.move', 'announcement', p_id,
    jsonb_build_object('title', v_me.title, 'order', v_from),
    jsonb_build_object('title', v_me.title, 'order', v_to));
  return jsonb_build_object('ok', true);
end;
$$;

-- ═════════════════════════════════════ 權限 ═════════════════════════════════════
-- 明確收回、只給後端（跟 017、024 一樣）

revoke all on function public.announcement_check(text, text, date, date) from public, anon, authenticated;
revoke all on function public.taipei_day_start(date) from public, anon, authenticated;
revoke all on function public.announcement_audit_row(public.announcements) from public, anon, authenticated;
revoke all on function public.admin_create_announcement(bigint, text, text, date, date) from public, anon, authenticated;
revoke all on function public.admin_update_announcement(bigint, bigint, text, text, date, date) from public, anon, authenticated;
revoke all on function public.admin_delete_announcement(bigint, bigint) from public, anon, authenticated;
revoke all on function public.admin_move_announcement(bigint, bigint, int) from public, anon, authenticated;
grant execute on function public.announcement_check(text, text, date, date) to service_role;
grant execute on function public.taipei_day_start(date) to service_role;
grant execute on function public.announcement_audit_row(public.announcements) to service_role;
grant execute on function public.admin_create_announcement(bigint, text, text, date, date) to service_role;
grant execute on function public.admin_update_announcement(bigint, bigint, text, text, date, date) to service_role;
grant execute on function public.admin_delete_announcement(bigint, bigint) to service_role;
grant execute on function public.admin_move_announcement(bigint, bigint, int) to service_role;
