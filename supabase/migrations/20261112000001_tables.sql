-- 001 建立 13 張資料表、限制與索引
-- 設計與每個欄位的說明見 docs/04_系統設計.md 第一章；這裡的註解只寫「為什麼這樣限制」。
--
-- 共通規則：
--   * 每張表有 id（自動編號）與 created_at；會被修改的表另有 updated_at（由 003 的觸發器自動更新）。
--   * 時間點用 timestamptz；場次的日期與整點用台北時間存成 date 與 smallint。
--   * 金額用 int，單位新台幣元。
--   * 狀態用英文代碼，CHECK 限制只能填固定的值。
--   * 外鍵一律 ON DELETE RESTRICT：付款、退款、收據要保存 5 年，不能因為刪了上層資料就跟著消失。

-- ───────────────────────── 1. users 使用者 ─────────────────────────
create table public.users (
  id                    bigint generated always as identity primary key,
  line_user_id          text unique,               -- 刪除帳號後清空；空值可以有很多筆，不違反唯一
  line_display_name     text,
  name                  text,                      -- 第一次登入才填，所以可以是空的
  phone                 text,
  role                  text not null default 'customer',
  is_line_friend        boolean not null default false,
  privacy_agreed_at     timestamptz,
  token_version         int not null default 0,
  suspended_at          timestamptz,
  suspend_reason        text,
  unpaid_count          smallint not null default 0,
  banned_until          timestamptz,
  deletion_requested_at timestamptz,
  deleted_at            timestamptz,
  line_id_hash          text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint chk_users_role   check (role in ('customer', 'admin')),
  constraint chk_users_phone  check (phone ~ '^09[0-9]{8}$'),      -- 台灣手機：09 開頭共 10 碼（A1-Q1）
  constraint chk_users_unpaid check (unpaid_count >= 0),
  -- 停權一定要有原因（D4）
  constraint chk_users_suspend_reason check (suspended_at is null or suspend_reason is not null)
);

-- 登入時用雜湊值找回「停權或禁約中刪除帳號」的限制；大部分的人這欄是空的，只替有值的建索引
create index idx_users_line_id_hash on public.users (line_id_hash) where line_id_hash is not null;

-- ───────────────────────── 2. venues 場地 ─────────────────────────
create table public.venues (
  id             bigint generated always as identity primary key,
  name           text not null,
  type           text not null,
  capacity       smallint not null,
  equipment      text not null default '',         -- 一行一項
  notes          text not null default '',         -- 一行一項
  photo_urls     text[] not null default '{}',
  price_per_hour int not null default 300,
  open_hour      smallint not null default 9,
  close_hour     smallint not null default 21,
  is_active      boolean not null default true,
  sort_order     smallint not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint chk_venues_capacity check (capacity > 0),
  constraint chk_venues_price    check (price_per_hour > 0),
  constraint chk_venues_hours    check (0 <= open_hour and open_hour < close_hour and close_hour <= 24),
  constraint chk_venues_photos   check (cardinality(photo_urls) <= 5)   -- 最多 5 張（D1）
);

-- ───────────────────────── 3. venue_closures 暫停開放 ─────────────────────────
create table public.venue_closures (
  id         bigint generated always as identity primary key,
  venue_id   bigint not null references public.venues (id) on delete restrict,
  date       date not null,
  start_hour smallint not null,
  end_hour   smallint not null,                    -- 不含，13～15 表示 13:00–15:00
  reason     text not null,
  created_by bigint not null references public.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint chk_closures_hours check (0 <= start_hour and start_hour < end_hour and end_hour <= 24)
);

create index idx_closures_venue_date on public.venue_closures (venue_id, date);

-- ───────────────────────── 4. bookings 預約 ─────────────────────────
create table public.bookings (
  id             bigint generated always as identity primary key,
  user_id        bigint not null references public.users (id) on delete restrict,
  venue_id       bigint not null references public.venues (id) on delete restrict,
  date           date not null,
  start_hour     smallint not null,
  hours          smallint not null,
  price_per_hour int not null,                     -- 預約當下的價格，之後調價不影響
  amount         int not null,
  status         text not null default 'pending',
  expires_at     timestamptz not null,
  paid_at        timestamptz,
  cancelled_at   timestamptz,
  cancelled_by   text,
  unpaid_counted boolean not null default false,
  triggered_ban  boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint chk_bookings_hours  check (hours between 1 and 3),
  constraint chk_bookings_start  check (start_hour >= 0 and start_hour + hours <= 24),
  constraint chk_bookings_price  check (price_per_hour > 0),
  -- 金額一定等於單價 × 時數，由資料庫保證沒算錯
  constraint chk_bookings_amount check (amount = price_per_hour * hours),
  constraint chk_bookings_status check (status in
    ('pending', 'payment_confirming', 'paid', 'cancelling', 'expired', 'refund_pending', 'cancelled')),
  constraint chk_bookings_cancelled_by check (cancelled_by in ('customer', 'venue'))
);

-- 「我的預約」；create_booking 數這個人待付款有幾筆
create index idx_bookings_user_status on public.bookings (user_id, status);
-- 每分鐘的 expire_bookings 只找待付款的，所以只替待付款建索引
create index idx_bookings_pending_expires on public.bookings (expires_at) where status = 'pending';
-- 後台預約總覽
create index idx_bookings_venue_date on public.bookings (venue_id, date);

-- ───────────────────────── 5. booking_slots 被占用的時段 ─────────────────────────
-- 一小時一列。主鍵 (venue_id, date, hour) 同時擋「重複預約」和「預約撞上暫停開放」：
-- 同一場地、同一天、同一小時只能有一列，很多人同時送出也只有第一筆寫得進去。
create table public.booking_slots (
  venue_id   bigint not null references public.venues (id) on delete restrict,
  date       date not null,
  hour       smallint not null,                    -- 10 代表 10:00–11:00
  booking_id bigint references public.bookings (id) on delete cascade,
  closure_id bigint references public.venue_closures (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (venue_id, date, hour),
  constraint chk_slots_hour  check (hour between 0 and 23),
  -- 預約和暫停開放剛好填一個
  constraint chk_slots_owner check ((booking_id is null) <> (closure_id is null))
);

-- 釋放時段、刪除暫停開放時依編號刪除
create index idx_slots_booking on public.booking_slots (booking_id) where booking_id is not null;
create index idx_slots_closure on public.booking_slots (closure_id) where closure_id is not null;

-- ───────────────────────── 6. payments 付款 ─────────────────────────
create table public.payments (
  id                    bigint generated always as identity primary key,
  booking_id            bigint not null references public.bookings (id) on delete restrict,
  merchant_trade_no     text not null unique,
  ecpay_trade_no        text,
  amount                int not null,
  status                text not null default 'pending',
  paid_at               timestamptz,
  returned_at           timestamptz,               -- 瀏覽器被綠界導回的時間；主動查詢從這裡起算
  query_count           smallint not null default 0,
  payment_type          text,
  receipt_no            text unique,
  receipt_customer_name text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint chk_payments_amount   check (amount > 0),
  constraint chk_payments_status   check (status in ('pending', 'paid', 'failed', 'refunded')),
  constraint chk_payments_queries  check (query_count >= 0),
  -- 綠界規定訂單編號只能是英數字、最多 20 碼
  constraint chk_payments_trade_no check (merchant_trade_no ~ '^[A-Za-z0-9]{1,20}$')
);

-- 一筆預約最多一筆成功的付款（已付款、已退款都算成功過）
create unique index uq_booking_paid on public.payments (booking_id) where status not in ('pending', 'failed');
-- 預約明細要列出這筆預約的所有付款
create index idx_payments_booking on public.payments (booking_id);
-- 每 5 分鐘的主動查詢排程：只找「被導回但還沒確定」的付款
create index idx_payments_returned on public.payments (returned_at)
  where status = 'pending' and returned_at is not null;

-- ───────────────────────── 7. payment_notifications 綠界付款通知 ─────────────────────────
-- 不設外鍵：假的通知可能帶不存在的訂單編號，也要原樣存下來。
create table public.payment_notifications (
  id                bigint generated always as identity primary key,
  merchant_trade_no text not null,
  payload           jsonb not null,
  is_valid          boolean not null,
  invalid_reason    text,
  received_at       timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  constraint chk_notifications_reason check (invalid_reason in ('bad_checksum', 'amount_mismatch')),
  -- 正確的通知不會有「不正確的原因」
  constraint chk_notifications_valid  check (not is_valid or invalid_reason is null)
);

create index idx_notifications_trade_no on public.payment_notifications (merchant_trade_no);

-- ───────────────────────── 9. banks 銀行代號（refunds 會指到它，所以先建） ─────────────────────────
create table public.banks (
  code            text primary key,
  name            text not null,
  account_lengths smallint[] not null default '{}',   -- 空的表示還沒查到，用 10～14 碼檢查
  length_source   text,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint chk_banks_code check (code ~ '^[0-9]{3}$')
);

-- ───────────────────────── 8. refunds 退款 ─────────────────────────
create table public.refunds (
  id                    bigint generated always as identity primary key,
  booking_id            bigint not null references public.bookings (id) on delete restrict,
  payment_id            bigint not null references public.payments (id) on delete restrict,
  amount                int not null,
  reason                text not null,
  bank_code             text not null references public.banks (code) on delete restrict,
  account_no_encrypted  bytea,                     -- 後端用 AES-256-GCM 加密後才存；保存 5 年期滿清空
  account_masked        text not null,
  status                text not null default 'processing',
  transfer_ref          text,
  receipt_customer_name text,
  refund_receipt_no     text unique,
  succeeded_at          timestamptz,
  failure_reason        text,
  confirming_since      timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint chk_refunds_amount  check (amount > 0),
  constraint chk_refunds_reason  check (reason in ('customer_cancel', 'late_payment', 'venue_cancel')),
  constraint chk_refunds_status  check (status in ('processing', 'confirming', 'succeeded', 'failed')),
  constraint chk_refunds_failure check (failure_reason in ('invalid_account', 'not_transferred', 'retry_limit'))
);

-- 同一筆付款同時只能有一筆還沒失敗的退款，退款總額就不會超過實付金額
create unique index uq_refund_active on public.refunds (payment_id) where status <> 'failed';
create index idx_refunds_booking on public.refunds (booking_id);
-- 每分鐘的退款確認排程只找還沒有結果的
create index idx_refunds_open on public.refunds (status) where status in ('processing', 'confirming');

-- ───────────────────────── 10. announcements 公告 ─────────────────────────
create table public.announcements (
  id         bigint generated always as identity primary key,
  title      text not null,
  content    text not null,
  starts_at  timestamptz not null,
  ends_at    timestamptz not null,                 -- 一定要填，避免忘記關
  created_by bigint not null references public.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_announcements_period check (ends_at > starts_at)
);

-- 首頁只找還沒結束的公告
create index idx_announcements_ends on public.announcements (ends_at);

-- ───────────────────────── 11. audit_logs 操作紀錄 ─────────────────────────
-- 只能新增，不能修改、刪除、清空（003 的觸發器擋）。
create table public.audit_logs (
  id          bigint generated always as identity primary key,
  admin_id    bigint not null references public.users (id) on delete restrict,
  action      text not null,
  target_type text not null,
  target_id   bigint,
  before      jsonb,
  after       jsonb,
  created_at  timestamptz not null default now()
);

create index idx_audit_target  on public.audit_logs (target_type, target_id);
create index idx_audit_created on public.audit_logs (created_at);

-- ───────────────────────── 12. line_reminders 前一天提醒紀錄 ─────────────────────────
create table public.line_reminders (
  id         bigint generated always as identity primary key,
  booking_id bigint not null unique references public.bookings (id) on delete restrict,  -- 一筆預約只提醒一次
  user_id    bigint not null references public.users (id) on delete restrict,
  message_id uuid not null,
  kind       text not null,
  status     text not null default 'sending',
  error      text,
  attempts   smallint not null default 0,
  sent_at    timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_reminders_kind     check (kind in ('daily', 'instant')),
  constraint chk_reminders_status   check (status in ('sending', 'sent', 'failed')),
  constraint chk_reminders_attempts check (attempts between 0 and 3)   -- 最多重試到 3 次
);

create index idx_reminders_user on public.line_reminders (user_id);

-- ───────────────────────── 13. drive_exports Google Drive 備份紀錄 ─────────────────────────
create table public.drive_exports (
  id            bigint generated always as identity primary key,
  period_type   text not null,
  period        text not null,                     -- 2026-11-05 或 2026-11
  file_name     text,
  drive_file_id text,
  row_count     int,
  status        text not null,
  error         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint chk_exports_period_type check (period_type in ('daily', 'monthly')),
  constraint chk_exports_status      check (status in ('success', 'failed')),
  constraint uq_exports_period       unique (period_type, period)    -- 重新備份時覆蓋同一筆
);
