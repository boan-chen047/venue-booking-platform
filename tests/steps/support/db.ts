// BDD 用的資料庫連線與測試資料。
//
// 測試直接跑在 Supabase 專案上（11/13 決定用現在的專案，不另外開測試專案），所以：
//   * 測試帳號一律是 test- 開頭的假 LINE 使用者（真的 LINE 編號是 U 開頭，不會撞到真人）
//   * 測試場地排序值 900 以上，名稱是情境裡的「A 羽球場」「B 桌球室」
//   * 每個情境開始前、結束後都把這些資料清掉；跑測試的那幾分鐘，正式網站首頁會看到測試場地
import { createClient } from '@supabase/supabase-js'
import type { Database } from '../../../shared/types/database'

// 跟 nuxt dev 讀同一個 .env（Node 21 起內建）
try { process.loadEnvFile('.env') }
catch { /* CI 直接用環境變數 */ }

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) {
  throw new Error('BDD 需要 .env 裡的 SUPABASE_URL 和 SUPABASE_SECRET_KEY（見 .env.example）')
}

export const db = createClient<Database>(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
  auth: { persistSession: false },
})

/** 情境裡的人。小明、小華、王經理一開始就註冊好了；小美還沒登入過（共同假資料，features/README.md） */
export const PEOPLE = {
  小明: { lineUserId: 'test-xiaoming', phone: '0911000001', role: 'customer', registered: true },
  小華: { lineUserId: 'test-xiaohua', phone: '0911000002', role: 'customer', registered: true },
  小美: { lineUserId: 'test-xiaomei', phone: '', role: 'customer', registered: false },
  王經理: { lineUserId: 'test-manager', phone: '0911000003', role: 'admin', registered: true },
} as const
export type PersonName = keyof typeof PEOPLE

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

function check<T>(r: { data: T, error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}：${r.error.message}`)
  return r.data
}

/** 清掉所有測試資料。順序照外鍵：模擬銀行的轉帳、退款、通知 → 付款 → 預約（時段跟著刪）→ 暫停開放 → 帳號、場地 */
export async function cleanTestData(): Promise<void> {
  const users = check(await db.from('users').select('id').like('line_user_id', 'test-%'), '查測試帳號')
  const venues = check(await db.from('venues').select('id').gte('sort_order', TEST_SORT_ORDER).in('name', Object.keys(VENUES)), '查測試場地')
  const userIds = users.map(u => u.id)
  const venueIds = venues.map(v => v.id)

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
    check(await db.from('bookings').delete().in('id', ids), '刪預約')
  }
  if (venueIds.length) {
    check(await db.from('booking_slots').delete().in('venue_id', venueIds), '刪時段')
    check(await db.from('venue_closures').delete().in('venue_id', venueIds), '刪暫停開放')
  }
  if (userIds.length) check(await db.from('users').delete().in('id', userIds), '刪測試帳號')
  if (venueIds.length) check(await db.from('venues').delete().in('id', venueIds), '刪測試場地')
}

/** 每個情境開始前：清乾淨，再建好共同假資料。回傳場地與帳號的編號 */
export async function seedTestData(): Promise<{ venues: Map<string, number>, users: Map<string, number> }> {
  await cleanTestData()

  const venueRows = check(await db.from('venues').insert(
    Object.entries(VENUES).map(([name, v]) => ({ name, ...v, price_per_hour: 300, open_hour: 9, close_hour: 21 })),
  ).select('id, name'), '建測試場地')

  const userRows = check(await db.from('users').insert(
    Object.entries(PEOPLE).filter(([, p]) => p.registered).map(([name, p]) => ({
      line_user_id: p.lineUserId, line_display_name: name, name, phone: p.phone, role: p.role,
      privacy_agreed_at: new Date().toISOString(),
    })),
  ).select('id, name'), '建測試帳號')

  return {
    venues: new Map(venueRows.map(v => [v.name, v.id])),
    users: new Map(userRows.map(u => [u.name!, u.id])),
  }
}

export { check }
