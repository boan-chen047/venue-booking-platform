// 場地、時段、公告的資料存取。API 路由只呼叫這裡的函式，不直接寫查詢；
// 這樣查詢集中在一個地方，資料表有變動時只要改這個檔。
import type { Announcement, VenueDetail } from '#shared/types/venue'
import { parseEquipment } from '#shared/utils/equipment'
import { rangeState, slotState, type OccupiedSlot, type SlotState } from '#shared/utils/slotStatus'

/** venues 資料表的一列裡，畫面用得到的欄位 */
export interface VenueRow {
  id: number
  name: string
  type: string
  capacity: number
  equipment: string
  notes: string
  photo_urls: string[]
  price_per_hour: number
  open_hour: number
  close_hour: number
}
const VENUE_COLUMNS = 'id, name, type, capacity, equipment, notes, photo_urls, price_per_hour, open_hour, close_hour'

/** 首頁要列的場地：只列啟用中的，照後台設定的順序 */
export async function listActiveVenues(): Promise<VenueRow[]> {
  const { data, error } = await useDb().from('venues').select(VENUE_COLUMNS)
    .eq('is_active', true).order('sort_order').order('id')
  if (error) dbError('listActiveVenues', error)
  return data
}

/** 一個場地；不存在或已停用回 null（04：停用的場地回 404） */
export async function getActiveVenue(id: number): Promise<VenueRow | null> {
  if (!Number.isInteger(id) || id <= 0) return null
  const { data, error } = await useDb().from('venues').select(VENUE_COLUMNS)
    .eq('id', id).eq('is_active', true).maybeSingle()
  if (error) dbError('getActiveVenue', error)
  return data
}

/** 資料表的設備、注意事項是一段文字、一行一項；拆成陣列再給前端。設備每一項可以帶圖示（12/22，shared/utils/equipment.ts） */
export function toVenueDetail(v: VenueRow): VenueDetail {
  const lines = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean)
  return { ...v, equipment: parseEquipment(v.equipment), notes: lines(v.notes) }
}

/**
 * 某一天被占用的時段，依場地分組：Map<場地編號, Map<整點, 那一列>>。
 * 沒出現在裡面的整點就是空閒。
 * @param venueId 只查一個場地時帶；不帶就查所有場地（首頁用）
 */
export async function occupiedByVenue(date: string, venueId?: number): Promise<Map<number, Map<number, OccupiedSlot>>> {
  // bookings(...)：順著 booking_id 這條外鍵，把所屬預約的狀態一起帶回來；暫停開放的列這欄是 null
  let query = useDb().from('booking_slots')
    .select('venue_id, hour, closure_id, booking:bookings(status, expires_at, user_id)')
    .eq('date', date)
  if (venueId !== undefined) query = query.eq('venue_id', venueId)
  const { data, error } = await query
  if (error) dbError('occupiedByVenue', error)

  const byVenue = new Map<number, Map<number, OccupiedSlot>>()
  for (const row of data) {
    let hours = byVenue.get(row.venue_id)
    if (!hours) byVenue.set(row.venue_id, hours = new Map())
    hours.set(row.hour, { hour: row.hour, closure_id: row.closure_id, booking: row.booking })
  }
  return byVenue
}

/** 連續幾個整點合起來的狀態（首頁卡片用） */
export function venueRangeState(hours: Map<number, OccupiedSlot> | undefined, start: number, count: number, meId: number | null, now: Date): SlotState {
  return rangeState(Array.from({ length: count }, (_, i) => slotState(hours?.get(start + i), meId, now)))
}

/** 算「已成立」的預約狀態：已付款、付款確認中（錢已付、等通知）。資料庫裡打完的場次還是 paid，沒有 done（done 只是畫面上的顯示） */
const ESTABLISHED = ['paid', 'payment_confirming']

/** 這個人某一天已成立的預約有幾筆（首頁「我今天的場次」） */
export async function countMyBookings(userId: number, date: string): Promise<number> {
  const { count, error } = await useDb().from('bookings').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).eq('date', date).in('status', ESTABLISHED)
  if (error) dbError('countMyBookings', error)
  return count ?? 0
}

/** 一段日期裡已成立的預約占了哪些整點（每個場地的每個整點各算一次；首頁「熱門時段」） */
export async function establishedHours(from: string, to: string): Promise<number[]> {
  // bookings!inner：只留有對應預約、而且預約狀態符合的列（暫停開放的列沒有預約，會被拿掉）
  // 近 30 天可能超過 1000 個小時，一次讀不完（12/22 專案檢查）；照主鍵排序，分頁才不會重複或漏掉
  const rows = await fetchAll('establishedHours', (a, b) => useDb().from('booking_slots')
    .select('hour, booking:bookings!inner(status)')
    .gte('date', from).lte('date', to)
    .in('booking.status', ESTABLISHED)
    .order('venue_id').order('date').order('hour').range(a, b))
  return rows.map(r => r.hour)
}

/** 顯示期間內的公告，照後台排的順序最多 3 則（D5；12/21 改成手動排序）。跑馬燈只放標題 */
export async function activeAnnouncements(now: Date = new Date()): Promise<Announcement[]> {
  const iso = now.toISOString()
  const { data, error } = await useDb().from('announcements').select('id, title')
    .lte('starts_at', iso).gt('ends_at', iso)
    .order('sort_order').order('id').limit(3)
  if (error) dbError('activeAnnouncements', error)
  return data.map(a => ({ id: a.id, text: a.title }))
}
