-- 003 共用觸發器：自動更新 updated_at、操作紀錄不可修改
-- 函式都固定 search_path 為空、物件名稱寫全名（public.xxx），避免有人用同名物件騙過函式。

-- ───────────────────────── updated_at 自動更新 ─────────────────────────
-- 不靠後端記得填：只要有 UPDATE，就把 updated_at 改成現在。
create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger trg_users_updated_at          before update on public.users          for each row execute function public.set_updated_at();
create trigger trg_venues_updated_at         before update on public.venues         for each row execute function public.set_updated_at();
create trigger trg_bookings_updated_at       before update on public.bookings       for each row execute function public.set_updated_at();
create trigger trg_payments_updated_at       before update on public.payments       for each row execute function public.set_updated_at();
create trigger trg_banks_updated_at          before update on public.banks          for each row execute function public.set_updated_at();
create trigger trg_refunds_updated_at        before update on public.refunds        for each row execute function public.set_updated_at();
create trigger trg_announcements_updated_at  before update on public.announcements  for each row execute function public.set_updated_at();
create trigger trg_line_reminders_updated_at before update on public.line_reminders for each row execute function public.set_updated_at();
create trigger trg_drive_exports_updated_at  before update on public.drive_exports  for each row execute function public.set_updated_at();

-- ───────────────────────── 操作紀錄只能新增 ─────────────────────────
-- 就算後端程式寫錯、或有人拿到後端金鑰，也改不了、刪不掉已經寫下的紀錄（04 第一章 audit_logs）。
create function public.forbid_audit_log_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '操作紀錄只能新增，不能修改、刪除或清空'
    using errcode = 'P0001';
end;
$$;

-- 擋修改、刪除（一列一列檢查）
create trigger trg_audit_logs_no_change
  before update or delete on public.audit_logs
  for each row execute function public.forbid_audit_log_change();

-- 擋整張清空（TRUNCATE 不會觸發上面那個，要另外擋）
create trigger trg_audit_logs_no_truncate
  before truncate on public.audit_logs
  for each statement execute function public.forbid_audit_log_change();
