// ⚠ 開發用假資料：接上 Supabase 前讓畫面能做。所有 /api 假路由共用這一份，首頁、場地詳細、選時段看到的狀態才一致。
// 接上資料庫後整個檔案刪掉，改查 venues、venue_closures、bookings 資料表。
import type { SlotStatus } from '#shared/types/status'
import { defaultSlot } from '#shared/utils/slot'

export interface FakeVenue {
  id: number
  type: string
  name: string
  capacity: number
  equipment: string // 一行一項（資料表是 text）
  notes: string // 一行一項
  photo_urls: string[]
  price_per_hour: number
}

export const VENUES: FakeVenue[] = [
  { id: 1, type: '羽球場', name: '羽球 A 場', capacity: 8, price_per_hour: 300, photo_urls: [],
    equipment: '冷氣\n防眩燈光\n球拍 4 支可借\n球網、網柱\n飲水機',
    notes: '請穿室內運動鞋，鞋底不可有黑色橡膠。\n開場前 15 分鐘以前都可以取消，已付款會全額退回。\n時間到請讓出場地給下一組，器材放回原位。' },
  { id: 2, type: '羽球場', name: '羽球 B 場', capacity: 8, price_per_hour: 300, photo_urls: [],
    equipment: '冷氣\n防眩燈光\n球網、網柱', notes: '請穿室內運動鞋，鞋底不可有黑色橡膠。\n時間到請讓出場地給下一組。' },
  { id: 3, type: '桌球', name: '桌球 1 號桌', capacity: 4, price_per_hour: 300, photo_urls: [],
    equipment: '比賽級球桌\n球拍 2 支可借\n計分板', notes: '球請自備，現場也有販售。' },
  { id: 4, type: '籃球場', name: '籃球場', capacity: 20, price_per_hour: 300, photo_urls: [],
    equipment: '籃框 2 座\n計分板\n飲水機', notes: '禁止灌籃吊框。\n時間到請讓出場地給下一組。' },
  { id: 5, type: '多功能教室', name: '多功能教室', capacity: 30, price_per_hour: 300, photo_urls: [],
    equipment: '冷氣\n鏡面牆\n音響\n瑜珈墊 20 張', notes: '請脫鞋進入。\n音量請勿影響隔壁場地。' },
  { id: 6, type: '桌球', name: '桌球 2 號桌', capacity: 4, price_per_hour: 300, photo_urls: [],
    equipment: '比賽級球桌\n球拍 2 支可借', notes: '球請自備，現場也有販售。' },
]

interface Hold { mine: boolean, expires: number, bookingId?: number }
const holds = new Map<string, Hold>() // key：venueId|date|hour
const key = (venueId: number, date: string, hour: number) => `${venueId}|${date}|${hour}`

// 示範用的兩筆保留：羽球 B 場（別人，剩 12 分鐘）、桌球 1 號桌（你的，剩 2 分鐘）。
// 到期就在「下一個還能預約的時段」重新放一筆，開發時隨時都看得到保留中、你的保留、3 分鐘內變紅。
const DEMO = [
  { venueId: 2, mine: false, first: 12 * 60e3, cycle: 15 * 60e3 },
  { venueId: 3, mine: true, first: 2 * 60e3, cycle: 5 * 60e3 },
]
const demoKeys = new Map<number, string>()
let seeded = false
function ensureDemoHolds(now: number) {
  for (const d of DEMO) {
    const k = demoKeys.get(d.venueId)
    const h = k ? holds.get(k) : undefined
    if (h && h.expires > now) continue
    if (k) holds.delete(k)
    const slot = defaultSlot(new Date(now))
    const nk = key(d.venueId, slot.date, slot.hour)
    holds.set(nk, { mine: d.mine, expires: now + (seeded ? d.cycle : d.first) })
    demoKeys.set(d.venueId, nk)
  }
  seeded = true
}

/** 某場地某天某個整點的狀態（不管有沒有過截止，那由前端依時間判斷） */
export function hourStatus(venueId: number, date: string, hour: number, now = Date.now()): { status: SlotStatus, expires: number | null } {
  ensureDemoHolds(now)
  if (venueId === 5 && hour >= 18) return { status: 'closed', expires: null } // 多功能教室晚上暫停開放（社團借用）
  const h = holds.get(key(venueId, date, hour))
  if (h && h.expires > now) return { status: h.mine ? 'mine' : 'held', expires: h.expires }
  const day = Number(date.slice(8, 10))
  if (venueId === 4 || (venueId * 3 + hour + day) % 5 === 0) return { status: 'booked', expires: null } // 籃球場很熱門，整天都被訂
  return { status: 'free', expires: null }
}

/** 連續幾個整點合起來的狀態：有一個不是空閒就不是空閒（02：整段都沒人訂才算空閒） */
export function rangeStatus(venueId: number, date: string, hour: number, hours: number, now = Date.now()) {
  const list = Array.from({ length: hours }, (_, i) => hourStatus(venueId, date, hour + i, now))
  const ORDER: SlotStatus[] = ['mine', 'held', 'booked', 'closed']
  for (const s of ORDER) {
    const hit = list.find(x => x.status === s)
    if (hit) return hit
  }
  return { status: 'free' as const, expires: null }
}

let nextBookingId = 1001
/** 送出預約：整段都空著才成功，成功就保留 15 分鐘 */
export function createHold(venueId: number, date: string, hour: number, hours: number, now = Date.now()) {
  for (let h = hour; h < hour + hours; h++) {
    if (hourStatus(venueId, date, h, now).status !== 'free') return { ok: false as const, takenHour: h }
  }
  const id = nextBookingId++
  const expires = now + 15 * 60e3
  for (let h = hour; h < hour + hours; h++) holds.set(key(venueId, date, h), { mine: true, expires, bookingId: id })
  return { ok: true as const, id, expires }
}
