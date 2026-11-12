// 把資料庫裡「被占用的時段」換成畫面上的狀態代碼。純函式、不碰資料庫，方便寫單元測試。
// 沒有列＝空閒；有列的話看是預約還是暫停開放（booking_slots，04 第一章）。
import type { SlotStatus } from '../types/status'

/** booking_slots 的一列，加上它所屬預約的狀態（暫停開放的列沒有 booking） */
export interface OccupiedSlot {
  hour: number
  closure_id: number | null
  booking: { status: string, expires_at: string, user_id: number } | null
}

export interface SlotState {
  status: SlotStatus
  hold_expires_at: string | null // 只有待付款的保留有倒數
}

const FREE: SlotState = { status: 'free', hold_expires_at: null }

/**
 * 一個整點的狀態。
 * @param row 這個整點在 booking_slots 的列；沒有就是空閒
 * @param meId 目前登入的使用者編號，沒登入傳 null
 */
export function slotState(row: OccupiedSlot | undefined, meId: number | null, now: Date = new Date()): SlotState {
  if (!row) return FREE
  if (row.closure_id !== null || !row.booking) return { status: 'closed', hold_expires_at: null }
  const b = row.booking
  const mine = meId !== null && b.user_id === meId
  if (b.status === 'pending') {
    // 付款期限過了但排程還沒來得及釋放：以時間為準，當成空閒（create_booking 也會先把它釋放掉）
    if (new Date(b.expires_at).getTime() <= now.getTime()) return FREE
    return { status: mine ? 'mine' : 'held', hold_expires_at: b.expires_at }
  }
  // 付款確認中：時段繼續鎖住、不受 15 分鐘限制，所以沒有倒數
  if (b.status === 'payment_confirming') return { status: mine ? 'mine' : 'held', hold_expires_at: null }
  // 已付款、取消中（退款成功前時段還鎖著）
  return { status: 'booked', hold_expires_at: null }
}

/** 連續幾個整點合起來的狀態：有一個不是空閒就不是空閒（02：整段都沒人訂才算空閒）。
 *  同時有好幾種時，優先顯示跟自己有關的、再來是還有機會釋放的。 */
export function rangeState(states: SlotState[]): SlotState {
  const ORDER: SlotStatus[] = ['mine', 'held', 'booked', 'closed']
  for (const s of ORDER) {
    const hit = states.find(x => x.status === s)
    if (hit) return hit
  }
  return FREE
}
