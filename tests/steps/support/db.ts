// BDD 用的資料庫連線與測試資料。
//
// 測試直接跑在 Supabase 專案上（11/13 決定用現在的專案，不另外開測試專案），所以：
//   * 測試帳號一律是 test- 開頭的假 LINE 使用者（真的 LINE 編號是 U 開頭，不會撞到真人）
//   * 測試場地排序值 900 以上，名稱是情境裡的「A 羽球場」「B 桌球室」
//   * 每個情境開始前、結束後都把這些資料清掉；跑測試的那幾分鐘，正式網站首頁會看到測試場地
//   * 例外：情境裡的管理者「王經理」用一個長久保留的測試帳號 TEST（test-TEST，11/30 使用者要求）。
//     後台動作會寫操作紀錄，操作紀錄刪不掉、又用外鍵連著操作人，帳號也就刪不掉；
//     所以這個帳號不刪、每次沿用，操作紀錄上的操作人一律是「TEST」，一看就知道是測試留下的
//   * 情境在後台新增的場地（D1、E3 的「測試用籃球場」）排序值不在 900 以上，清的時候用「TEST 新增的、名稱是情境裡的」找出來
//   * 測試場地的照片（Storage 的 venues/{場地編號}/）跟場地一起刪
import { createClient } from '@supabase/supabase-js'
import type { Database } from '../../../shared/types/database'
import { PHOTO_BUCKET } from '../../../shared/utils/venuePhotos'

// 跟 nuxt dev 讀同一個 .env（Node 21 起內建）
try { process.loadEnvFile('.env') }
catch { /* CI 直接用環境變數 */ }

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) {
  throw new Error('BDD 需要 .env 裡的 SUPABASE_URL 和 SUPABASE_SECRET_KEY（見 .env.example）')
}

export const db = createClient<Database>(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
  auth: { persistSession: false },
})

/**
 * 情境裡的人。小明、小華、王經理一開始就註冊好了；小美還沒登入過（共同假資料，features/README.md）。
 * 王經理是長久保留的測試帳號 TEST（persistent：不刪、每次沿用，見檔頭），帳號上的姓名是「TEST」
 */
export const PEOPLE = {
  小明: { lineUserId: 'test-xiaoming', phone: '0911000001', role: 'customer', registered: true },
  小華: { lineUserId: 'test-xiaohua', phone: '0911000002', role: 'customer', registered: true },
  小美: { lineUserId: 'test-xiaomei', phone: '', role: 'customer', registered: false },
  王經理: { lineUserId: 'test-TEST', name: 'TEST', phone: '0911000009', role: 'admin', registered: true, persistent: true },
  // D4「另一位管理者李主任」：只在那個情境由步驟建立，不做任何後台動作（不會留下操作紀錄），所以跟其他人一樣每次刪掉
  李主任: { lineUserId: 'test-li', phone: '0911000008', role: 'admin', registered: false },
} as const
export type PersonName = keyof typeof PEOPLE

/** 帳號上的 LINE 名稱：長久保留的測試帳號用它自己的（TEST），其他用情境裡的稱呼 */
export function displayName(who: PersonName): string {
  const p = PEOPLE[who]
  return 'name' in p ? p.name : who
}

export function isPerson(name: string): name is PersonName {
  return name in PEOPLE
}

/** 情境裡的場地。價格、開放時間由背景的「場地「＿」每小時 ＿ 元…」設定 */
export const VENUES = {
  'A 羽球場': { type: '羽球場', capacity: 12, sort_order: 900 },
  'B 桌球室': { type: '桌球', capacity: 4, sort_order: 901 },
} as const
export type VenueName = keyof typeof VENUES
const TEST_SORT_ORDER = 900
/** 情境裡由王經理在後台新增的場地名稱（D1、E3）。只清 TEST 帳號新增、名稱在這裡面的，不會動到正式場地 */
export const CREATED_VENUES = ['測試用籃球場'] as const

function check<T>(r: { data: T, error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}：${r.error.message}`)
  return r.data
}

/** 清掉所有測試資料。順序照外鍵：模擬銀行的轉帳、退款、通知 → 付款 → LINE 提醒紀錄 → 預約（時段跟著刪）→ 暫停開放 → 公告 → 帳號、場地 */
export async function cleanTestData(): Promise<void> {
  // 已刪除的測試帳號（A2）LINE 編號清空了，用 is_test 找（migration 024：當過測試帳號就一直是 true）
  const users = check(await db.from('users').select('id, line_user_id').or('line_user_id.like.test-%,is_test.eq.true'), '查測試帳號')
  const venues = check(await db.from('venues').select('id').gte('sort_order', TEST_SORT_ORDER).in('name', Object.keys(VENUES)), '查測試場地')
  const userIds = users.map(u => u.id)
  const venueIds = [...venues.map(v => v.id), ...await createdTestVenues(users)]

  const bookingIds = new Set<number>()
  if (userIds.length) for (const b of check(await db.from('bookings').select('id').in('user_id', userIds), '查預約')) bookingIds.add(b.id)
  if (venueIds.length) for (const b of check(await db.from('bookings').select('id').in('venue_id', venueIds), '查預約')) bookingIds.add(b.id)
  const ids = [...bookingIds]

  if (ids.length) {
    // 模擬銀行用退款編號當轉帳序號；不清掉的話，下一個情境用同一個帳號會被當成「以前轉過」（998 的規則）
    const refunds = check(await db.from('refunds').select('id').in('booking_id', ids), '查退款')
    if (refunds.length) check(await db.from('mock_bank_transfers').delete().in('ref', refunds.map(f => String(f.id))), '刪模擬銀行的轉帳')
    check(await db.from('refunds').delete().in('booking_id', ids), '刪退款')
    const payments = check(await db.from('payments').select('merchant_trade_no').in('booking_id', ids), '查付款')
    const tradeNos = payments.map(p => p.merchant_trade_no)
    if (tradeNos.length) check(await db.from('payment_notifications').delete().in('merchant_trade_no', tradeNos), '刪付款通知')
    check(await db.from('payments').delete().in('booking_id', ids), '刪付款')
    check(await db.from('line_reminders').delete().in('booking_id', ids), '刪 LINE 提醒紀錄')
    check(await db.from('bookings').delete().in('id', ids), '刪預約')
  }
  if (venueIds.length) {
    await removeVenuePhotos(venueIds)
    check(await db.from('booking_slots').delete().in('venue_id', venueIds), '刪時段')
    check(await db.from('venue_closures').delete().in('venue_id', venueIds), '刪暫停開放')
  }
  // 測試發的公告（D5）：都在測試帳號名下（王經理是長久保留的 TEST）。真的管理者發的不動
  if (userIds.length) check(await db.from('announcements').delete().in('created_by', userIds), '刪測試的公告')
  // 長久保留的測試帳號（TEST）不刪：它的預約、付款上面已經清掉了
  const keep = new Set<string>(Object.values(PEOPLE).filter(p => 'persistent' in p && p.persistent).map(p => p.lineUserId))
  const removable = users.filter(u => !keep.has(u.line_user_id ?? '')).map(u => u.id)
  if (removable.length) check(await db.from('users').delete().in('id', removable), '刪測試帳號')
  if (venueIds.length) check(await db.from('venues').delete().in('id', venueIds), '刪測試場地')
  // 測試的備份紀錄（E4，開發模式寫的 is_test，migration 022）；正式的不動
  check(await db.from('drive_exports').delete().eq('is_test', true), '刪測試的備份紀錄')
}

/** 情境在後台新增的場地：TEST 帳號的「新增場地」操作紀錄裡、名稱是 CREATED_VENUES 的，而且還在 */
async function createdTestVenues(users: { id: number, line_user_id: string | null }[]): Promise<number[]> {
  const admins = users.filter(u => Object.values(PEOPLE).some(p => 'persistent' in p && p.persistent && p.lineUserId === u.line_user_id)).map(u => u.id)
  if (!admins.length) return []
  // 先找名稱對得上、還在的場地（通常 0～1 個），再到操作紀錄確認是 TEST 新增的。
  // 反過來（先撈 TEST 全部的新增紀錄）會隨紀錄越積越多，超過 1000 筆就漏掉
  const candidates = check(await db.from('venues').select('id').in('name', [...CREATED_VENUES]), '查情境新增的場地').map(v => v.id)
  if (!candidates.length) return []
  const logs = check(await db.from('audit_logs').select('target_id').eq('action', 'venue.create').in('admin_id', admins).in('target_id', candidates), '查新增場地的紀錄')
  return [...new Set(logs.map(l => l.target_id).filter((id): id is number => id !== null))]
}

/** 刪掉測試場地在 Storage 的照片。儲存空間還沒建（migration 018 之前）或刪不掉都不擋清理：留下的只是測試照片 */
async function removeVenuePhotos(venueIds: number[]): Promise<void> {
  const bucket = db.storage.from(PHOTO_BUCKET)
  for (const id of venueIds) {
    const { data, error } = await bucket.list(`venues/${id}`)
    if (error || !data?.length) continue
    await bucket.remove(data.map(f => `venues/${id}/${f.name}`))
  }
}

/** 每個情境開始前：清乾淨，再建好共同假資料。回傳場地與帳號的編號 */
export async function seedTestData(): Promise<{ venues: Map<string, number>, users: Map<string, number> }> {
  await cleanTestData()

  const venueRows = check(await db.from('venues').insert(
    Object.entries(VENUES).map(([name, v]) => ({ name, ...v, price_per_hour: 300, open_hour: 9, close_hour: 21 })),
  ).select('id, name'), '建測試場地')

  // 每次新建的測試帳號；長久保留的（TEST）沒有就建、有就沿用（狀態還原成管理者、沒停權、沒禁約）
  const fresh = Object.entries(PEOPLE).filter(([, p]) => p.registered && !('persistent' in p && p.persistent))
  const userRows = check(await db.from('users').insert(
    fresh.map(([name, p]) => ({
      line_user_id: p.lineUserId, line_display_name: name, name, phone: p.phone, role: p.role,
      privacy_agreed_at: new Date().toISOString(),
    })),
  ).select('id, line_user_id'), '建測試帳號')
  const kept = Object.entries(PEOPLE).filter(([, p]) => 'persistent' in p && p.persistent)
  const keptRows = check(await db.from('users').upsert(
    kept.map(([, p]) => ({
      line_user_id: p.lineUserId, line_display_name: 'name' in p ? p.name : p.lineUserId, name: 'name' in p ? p.name : p.lineUserId,
      phone: p.phone, role: p.role, privacy_agreed_at: new Date().toISOString(),
      suspended_at: null, suspend_reason: null, banned_until: null, ban_reason: null, unpaid_count: 0, unpaid_month: null,
      deletion_requested_at: null, deleted_at: null,
    })),
    { onConflict: 'line_user_id' },
  ).select('id, line_user_id'), '準備長久保留的測試帳號')

  // 用情境裡的稱呼（小明、王經理）對應帳號編號；王經理的帳號姓名是 TEST，所以用 LINE 編號對
  const byLine = new Map([...userRows, ...keptRows].map(u => [u.line_user_id, u.id]))
  return {
    venues: new Map(venueRows.map(v => [v.name, v.id])),
    users: new Map(Object.entries(PEOPLE).filter(([, p]) => byLine.has(p.lineUserId)).map(([name, p]) => [name, byLine.get(p.lineUserId)!])),
  }
}

export { check }
