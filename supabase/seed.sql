-- 範例資料：開發和展示用的場地，內容跟 server/utils/fakeStore.ts 的假資料一樣，
-- 換成讀資料庫後畫面看起來不會變。
-- 這不是 migration：`supabase db push` 預設不會跑它，要加 --include-seed 才會。
-- 已經有場地就不再新增，重跑不會變成兩份。

insert into public.venues (name, type, capacity, price_per_hour, sort_order, equipment, notes)
select v.name, v.type, v.capacity, 300, v.sort_order, v.equipment, v.notes
from (values
  ('羽球 A 場', '羽球場', 8, 1,
   E'冷氣\n防眩燈光\n球拍 4 支可借\n球網、網柱\n飲水機',
   E'請穿室內運動鞋，鞋底不可有黑色橡膠。\n開場前 15 分鐘以前都可以取消，已付款會全額退回。\n時間到請讓出場地給下一組，器材放回原位。'),
  ('羽球 B 場', '羽球場', 8, 2,
   E'冷氣\n防眩燈光\n球網、網柱',
   E'請穿室內運動鞋，鞋底不可有黑色橡膠。\n時間到請讓出場地給下一組。'),
  ('桌球 1 號桌', '桌球', 4, 3,
   E'比賽級球桌\n球拍 2 支可借\n計分板',
   E'球請自備，現場也有販售。'),
  ('籃球場', '籃球場', 20, 4,
   E'籃框 2 座\n計分板\n飲水機',
   E'禁止灌籃吊框。\n時間到請讓出場地給下一組。'),
  ('多功能教室', '多功能教室', 30, 5,
   E'冷氣\n鏡面牆\n音響\n瑜珈墊 20 張',
   E'請脫鞋進入。\n音量請勿影響隔壁場地。'),
  ('桌球 2 號桌', '桌球', 4, 6,
   E'比賽級球桌\n球拍 2 支可借',
   E'球請自備，現場也有販售。'),
  -- 12/01 補到 10 個（01 需求書：10 個場地）
  ('羽球 C 場', '羽球場', 8, 7,
   E'冷氣\n防眩燈光\n球網、網柱',
   E'請穿室內運動鞋，鞋底不可有黑色橡膠。\n時間到請讓出場地給下一組。'),
  ('羽球 D 場', '羽球場', 8, 8,
   E'冷氣\n防眩燈光\n球網、網柱',
   E'請穿室內運動鞋，鞋底不可有黑色橡膠。\n時間到請讓出場地給下一組。'),
  ('桌球 3 號桌', '桌球', 4, 9,
   E'比賽級球桌\n球拍 2 支可借',
   E'球請自備，現場也有販售。'),
  ('桌球 4 號桌', '桌球', 4, 10,
   E'比賽級球桌\n球拍 2 支可借',
   E'球請自備，現場也有販售。')
) as v (name, type, capacity, sort_order, equipment, notes)
where not exists (select 1 from public.venues);

-- 開發用的兩個帳號。line_user_id 用 dev- 開頭，不是真的 LINE 帳號，真的 LINE 登入不會撞到。
--   dev-customer：接上 LINE 登入前，開發模式按「登入」就是這個人（server/utils/currentUser.ts）
--   dev-admin   ：公告要有發布的管理者，先放一個
-- 已經有就不再新增。
insert into public.users (line_user_id, line_display_name, name, phone, role, privacy_agreed_at)
values
  ('dev-customer', '王小明', '王小明', '0912345678', 'customer', now()),
  ('dev-admin',    '場館管理員', '場館管理員', '0911222333', 'admin', now())
on conflict (line_user_id) do nothing;

-- 範例公告：顯示 30 天。已經有公告就不再新增。
insert into public.announcements (title, content, starts_at, ends_at, created_by)
select a.title, a.content, now() - a.age, now() + interval '30 days',
       (select id from public.users where line_user_id = 'dev-admin')
from (values
  ('羽球 B 場地板整修，下週一暫停開放一天', '整修期間已預約的場次會由場館聯絡改期。', interval '1 hour'),
  ('桌球 2 號桌更換球網，週三上午暫停半天', '下午 13:00 起恢復開放。', interval '2 hours'),
  ('新增飲水機，位置在羽球場入口旁', '請自備水壺。', interval '3 hours')
) as a (title, content, age)
where not exists (select 1 from public.announcements);
