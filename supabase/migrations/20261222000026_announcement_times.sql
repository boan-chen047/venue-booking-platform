-- 026 公告的顯示期間精確到分（12/22 使用者決定）
--
-- 原本後台只填開始日、結束日：開始日 00:00 出現、結束日隔天 00:00 消失（migration 025）。
-- 改成開始、結束都填日期和時間（到分）：開始那一分鐘出現；後台填的結束是最後還看得到的那一分鐘，
-- 所以存進 ends_at 的是再加 1 分鐘（消失的那一刻），換算在 shared/utils/announcement.ts。
-- 資料表本來就存時間（starts_at、ends_at），不用改資料表、不用搬資料；以前的公告照原本的時間顯示。
--
-- 一、新增收時間的函式（名稱一樣、參數是 timestamptz）：
--   admin_create_announcement(p_admin_id, p_title, p_note, p_starts_at, p_ends_at)
--   admin_update_announcement(p_admin_id, p_id, p_title, p_note, p_starts_at, p_ends_at)
--   結束要晚於開始；秒數捨去到分。
-- 二、025 收日期的兩支保留，改成換算成時間後呼叫新的：
--   要先套這支 migration 再部署新程式（新程式呼叫的是一的函式）；中間這段時間，舊程式照常能發布、修改。
-- 三、操作紀錄的內容改記開始、結束的台灣時間（starts_at、ends_at，例如 2026-12-22 09:30），
--   以前記的開始日、結束日（start_date、end_date）照舊顯示。

-- ═════════════════════════════════════ 共用 ═════════════════════════════════════

-- 檢查內容、備註、開始和結束時間，丟 VALIDATION_FAILED（detail 是表單的欄位名）
create function public.announcement_check_at(p_title text, p_note text, p_starts_at timestamptz, p_ends_at timestamptz)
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
  if p_starts_at is null then
    raise exception 'VALIDATION_FAILED' using detail = 'start_date';
  end if;
  if p_ends_at is null or date_trunc('minute', p_ends_at) <= date_trunc('minute', p_starts_at) then
    raise exception 'VALIDATION_FAILED' using detail = 'end_date';
  end if;
end;
$$;

-- 公告這一列 → 操作紀錄的內容。開始、結束記台灣時間到分
create or replace function public.announcement_audit_row(p_row public.announcements)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'title', p_row.title,
    'note', p_row.content,
    'starts_at', to_char(p_row.starts_at at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI'),
    'ends_at', to_char(p_row.ends_at at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI'));
$$;

-- ═════════════════════════════════════ 一、收時間的函式 ═════════════════════════════════════

-- 發布（D5）。排在最前面。回傳 { ok, id }
create function public.admin_create_announcement(p_admin_id bigint, p_title text, p_note text, p_starts_at timestamptz, p_ends_at timestamptz)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_row public.announcements;
begin
  perform public.announcement_check_at(p_title, p_note, p_starts_at, p_ends_at);
  perform public.admin_lock(p_admin_id);
  lock table public.announcements in share row exclusive mode;

  insert into public.announcements (title, content, starts_at, ends_at, created_by, sort_order)
  values (btrim(p_title), btrim(coalesce(p_note, '')),
          date_trunc('minute', p_starts_at), date_trunc('minute', p_ends_at), p_admin_id,
          coalesce((select min(sort_order) from public.announcements), 1) - 1)
  returning * into v_row;

  perform public.admin_audit(p_admin_id, 'announcement.create', 'announcement', v_row.id, null, public.announcement_audit_row(v_row));
  return jsonb_build_object('ok', true, 'id', v_row.id);
end;
$$;

-- 修改（D5）。四個欄位都要帶（畫面送的是整張表單）；操作紀錄只放改了的欄位。回傳 { ok, changed }
create function public.admin_update_announcement(p_admin_id bigint, p_id bigint, p_title text, p_note text, p_starts_at timestamptz, p_ends_at timestamptz)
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
  perform public.announcement_check_at(p_title, p_note, p_starts_at, p_ends_at);
  perform public.admin_lock(p_admin_id);
  lock table public.announcements in share row exclusive mode;
  select * into v_old from public.announcements where id = p_id;
  if not found then raise exception 'NOT_FOUND'; end if;

  v_before := public.announcement_audit_row(v_old);
  v_new := v_old;
  v_new.title := btrim(p_title);
  v_new.content := btrim(coalesce(p_note, ''));
  v_new.starts_at := date_trunc('minute', p_starts_at);
  v_new.ends_at := date_trunc('minute', p_ends_at);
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

-- ═════════════════════════════════════ 二、025 收日期的函式改成轉呼叫 ═════════════════════════════════════

-- 開始日 00:00 到結束日隔天 00:00
create or replace function public.admin_create_announcement(p_admin_id bigint, p_title text, p_note text, p_start_date date, p_end_date date)
returns jsonb
language plpgsql
set search_path = ''
as $$
begin
  perform public.announcement_check(p_title, p_note, p_start_date, p_end_date);
  return public.admin_create_announcement(p_admin_id, p_title, p_note,
    public.taipei_day_start(p_start_date), public.taipei_day_start(p_end_date + 1));
end;
$$;

-- 日期沒改就保留原本的時間（跟 025 一樣），改了的換成那天 00:00、結束日隔天 00:00
create or replace function public.admin_update_announcement(p_admin_id bigint, p_id bigint, p_title text, p_note text, p_start_date date, p_end_date date)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_old    public.announcements;
  v_starts timestamptz;
  v_ends   timestamptz;
begin
  perform public.announcement_check(p_title, p_note, p_start_date, p_end_date);
  select * into v_old from public.announcements where id = p_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  v_starts := case when (v_old.starts_at at time zone 'Asia/Taipei')::date = p_start_date
                   then v_old.starts_at else public.taipei_day_start(p_start_date) end;
  v_ends := case when ((v_old.ends_at - interval '1 microsecond') at time zone 'Asia/Taipei')::date = p_end_date
                 then v_old.ends_at else public.taipei_day_start(p_end_date + 1) end;
  return public.admin_update_announcement(p_admin_id, p_id, p_title, p_note, v_starts, v_ends);
end;
$$;

-- ═════════════════════════════════════ 權限 ═════════════════════════════════════
-- 明確收回、只給後端（跟 025 一樣）

revoke all on function public.announcement_check_at(text, text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.admin_create_announcement(bigint, text, text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.admin_update_announcement(bigint, bigint, text, text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.announcement_check_at(text, text, timestamptz, timestamptz) to service_role;
grant execute on function public.admin_create_announcement(bigint, text, text, timestamptz, timestamptz) to service_role;
grant execute on function public.admin_update_announcement(bigint, bigint, text, text, timestamptz, timestamptz) to service_role;
