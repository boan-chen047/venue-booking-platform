-- 018 場地照片（D1 規則 5）：Supabase Storage 的儲存空間＋新增、刪除、調順序三支後台函式（12/01）
--
-- 照片放在 Supabase Storage（P2，11/27 決定）：一個公開讀取的儲存空間 venue-photos，
-- 只收 JPG、PNG、WebP，每張 5MB 以內（儲存空間本身就擋，後端再擋一次）。
-- storage.objects 不加任何 RLS 政策：訪客、登入的人都不能直接上傳或刪除，只有後端（service_role）可以。
-- 上傳時由後端確認是管理者、場地還沒滿 5 張後，發一個一次性的上傳網址（createSignedUploadUrl），
-- 瀏覽器直接把檔案傳到 Storage：Vercel 的函式收的請求最大 4.5MB，5MB 的照片沒辦法經過我們的伺服器。
-- 傳完再呼叫後端，後端確認檔案真的在、大小和格式對，才呼叫這裡的 admin_add_venue_photo 加進場地。
--
-- 照片順序就是 venues.photo_urls 陣列的順序，第一張當卡片照片（資料表的 check 已經限制最多 5 張）。
-- 三支函式跟 017 一樣：同一個交易裡確認管理者 → 鎖場地 → 檢查 → 寫入 → 記操作紀錄（E3）；被擋下的不寫、不記。
-- 操作紀錄的 action：venue.photo_add、venue.photo_delete、venue.photo_move，target 是場地；
-- before／after 放照片的檔名（photo）和第幾張（position）；新增、刪除另外放網址 photo_url（畫面不顯示，留著查問題用）。
-- 檔名由後端從 Storage 的路徑解出來傳進來（路徑裡存了原始檔名，見 shared/utils/venuePhotos.ts）。

-- ───────────────────────── 儲存空間 ─────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('venue-photos', 'venue-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
-- 之前手動建過同名的儲存空間也照這裡的限制補上
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- ───────────────────────── 新增照片 ─────────────────────────
-- 加在最後面。已經 5 張丟 PHOTO_LIMIT；同一個網址已經在裡面（重送）不再加、不再記，回目前的照片。
-- 回傳 { ok, photo_urls }。
create function public.admin_add_venue_photo(p_admin_id bigint, p_venue_id bigint, p_url text, p_name text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_venue public.venues;
begin
  perform public.admin_lock(p_admin_id);
  if coalesce(btrim(p_url), '') = '' then raise exception 'VALIDATION_FAILED' using detail = 'photo'; end if;
  select * into v_venue from public.venues where id = p_venue_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;

  if p_url = any(v_venue.photo_urls) then
    return jsonb_build_object('ok', true, 'photo_urls', to_jsonb(v_venue.photo_urls));
  end if;
  if cardinality(v_venue.photo_urls) >= 5 then raise exception 'PHOTO_LIMIT'; end if;

  update public.venues set photo_urls = photo_urls || p_url, updated_at = now()
   where id = p_venue_id
  returning * into v_venue;

  perform public.admin_audit(p_admin_id, 'venue.photo_add', 'venue', p_venue_id, null, jsonb_build_object(
    'photo', coalesce(p_name, ''), 'position', cardinality(v_venue.photo_urls), 'photo_url', p_url));
  return jsonb_build_object('ok', true, 'photo_urls', to_jsonb(v_venue.photo_urls));
end;
$$;

-- ───────────────────────── 刪除照片 ─────────────────────────
-- 最後一張也能刪（Q7：卡片改顯示預設圖）。照片不在這個場地（已經被別人刪掉、或亂帶的網址）丟 NOT_FOUND。
-- Storage 裡的檔案由後端在這支成功後刪；這裡先把網址拿掉，畫面就不會再出現。回傳 { ok, photo_urls }。
create function public.admin_delete_venue_photo(p_admin_id bigint, p_venue_id bigint, p_url text, p_name text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_venue    public.venues;
  v_position int;
begin
  perform public.admin_lock(p_admin_id);
  select * into v_venue from public.venues where id = p_venue_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  v_position := array_position(v_venue.photo_urls, p_url);
  if v_position is null then raise exception 'NOT_FOUND'; end if;

  update public.venues set photo_urls = array_remove(photo_urls, p_url), updated_at = now()
   where id = p_venue_id
  returning * into v_venue;

  perform public.admin_audit(p_admin_id, 'venue.photo_delete', 'venue', p_venue_id, jsonb_build_object(
    'photo', coalesce(p_name, ''), 'position', v_position, 'photo_url', p_url), null);
  return jsonb_build_object('ok', true, 'photo_urls', to_jsonb(v_venue.photo_urls));
end;
$$;

-- ───────────────────────── 調整照片順序 ─────────────────────────
-- p_offset：-1 往前、1 往後，跟旁邊那張對調（Q7：用「往前」「往後」，不做拖拉）。
-- 第一張不能往前、最後一張不能往後：丟 VALIDATION_FAILED（detail = 'position'）。回傳 { ok, photo_urls }。
create function public.admin_move_venue_photo(p_admin_id bigint, p_venue_id bigint, p_url text, p_offset int, p_name text)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_venue public.venues;
  v_from  int;
  v_to    int;
  v_urls  text[];
begin
  perform public.admin_lock(p_admin_id);
  if p_offset is null or p_offset not in (-1, 1) then raise exception 'VALIDATION_FAILED' using detail = 'position'; end if;
  select * into v_venue from public.venues where id = p_venue_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  v_from := array_position(v_venue.photo_urls, p_url);
  if v_from is null then raise exception 'NOT_FOUND'; end if;
  v_to := v_from + p_offset;
  if v_to < 1 or v_to > cardinality(v_venue.photo_urls) then raise exception 'VALIDATION_FAILED' using detail = 'position'; end if;

  v_urls := v_venue.photo_urls;
  v_urls[v_from] := v_venue.photo_urls[v_to];
  v_urls[v_to] := p_url;
  update public.venues set photo_urls = v_urls, updated_at = now() where id = p_venue_id;

  perform public.admin_audit(p_admin_id, 'venue.photo_move', 'venue', p_venue_id,
    jsonb_build_object('photo', coalesce(p_name, ''), 'position', v_from),
    jsonb_build_object('photo', coalesce(p_name, ''), 'position', v_to));
  return jsonb_build_object('ok', true, 'photo_urls', to_jsonb(v_urls));
end;
$$;

-- ───────────────────────── 權限（跟 017 一樣只給後端） ─────────────────────────
revoke all on function public.admin_add_venue_photo(bigint, bigint, text, text) from public, anon, authenticated;
revoke all on function public.admin_delete_venue_photo(bigint, bigint, text, text) from public, anon, authenticated;
revoke all on function public.admin_move_venue_photo(bigint, bigint, text, int, text) from public, anon, authenticated;
grant execute on function public.admin_add_venue_photo(bigint, bigint, text, text) to service_role;
grant execute on function public.admin_delete_venue_photo(bigint, bigint, text, text) to service_role;
grant execute on function public.admin_move_venue_photo(bigint, bigint, text, int, text) to service_role;

-- 讓 API（PostgREST）馬上讀到新的函式（跟 017 一樣）
notify pgrst, 'reload schema';
