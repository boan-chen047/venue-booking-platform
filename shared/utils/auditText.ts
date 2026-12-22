// 操作紀錄（E3）的中文：操作類型代碼 → 中文、修改前後的欄位 → 「價格 300 → 350」這種一行一行的說明。
// 後端存代碼、前端只在這裡換中文（跟 StatusChip 同一個做法），改說法不用動資料庫。
import { equipmentText } from './equipment'
import { formatHour, taipeiDateTime } from './slot'

/** 操作類型代碼 → 中文（E3 情境的「操作類型」欄）；順序就是類型選單的順序 */
export const AUDIT_ACTIONS: Record<string, string> = {
  'venue.create': '新增場地',
  'venue.update_info': '修改場地資訊',
  'venue.update_price': '調整價格',
  'venue.update_hours': '調整開放時間',
  'venue.deactivate': '停用場地',
  'venue.activate': '啟用場地',
  'closure.create': '暫停開放',
  'closure.cancel': '取消暫停開放',
  'venue.photo_add': '上傳照片',
  'venue.photo_delete': '刪除照片',
  'venue.photo_move': '調整照片順序',
  'payment_recheck': '重新查詢付款',
  'refund_recheck': '重新查詢退款',
  'export.retry': '重新備份',
  'user.suspend': '停權',
  'user.unsuspend': '解除停權',
  'user.lift_ban': '提前解除禁約',
  'announcement.create': '發布公告',
  'announcement.update': '修改公告',
  'announcement.delete': '刪除公告',
  'announcement.move': '調整公告順序',
}

export function auditActionText(action: string): string {
  return AUDIT_ACTIONS[action] ?? action
}

/** 欄位代碼 → 中文 */
const FIELD: Record<string, string> = {
  name: '名稱', type: '類型', capacity: '可容納人數', equipment: '設備', notes: '注意事項',
  price_per_hour: '價格（每小時）', open_hour: '開門', close_hour: '關門', is_active: '狀態',
  venue_name: '場地', date: '日期', start_hour: '開始', end_hour: '結束', reason: '原因',
  photo: '照片', position: '位置',
  period: '備份日期', status: '結果', error: '失敗原因', failure_reason: '失敗原因',
  banned_until: '禁約到', ban_reason: '禁約原因', unpaid_count: '本月未付款',
  title: '內容', note: '備註', start_date: '開始日', end_date: '結束日', order: '順序',
  // 公告 12/22 起到分（migration 026）：資料庫記的結束是消失的那一刻，畫面跟後台表單一樣顯示「顯示到」最後那一分鐘
  starts_at: '開始', ends_at: '顯示到',
}

/** 不顯示的欄位：內部編號、照片的完整網址（留著查問題用，畫面看檔名就好） */
const HIDDEN = new Set(['venue_id', 'photo_url', 'new_refund_id'])

/** 「結果」欄：備份、重新查詢付款和退款 */
const STATUS_TEXT: Record<string, string> = {
  success: '成功', failed: '失敗',
  pending: '待付款', paid: '已付款', refund_pending: '已付款，待退款', duplicate_paid: '重複付款，待退款', amount_mismatch: '金額不符',
  processing: '退款處理中', confirming: '退款確認中', succeeded: '退款成功',
}
const REFUND_FAILURE: Record<string, string> = { invalid_account: '帳號有誤', not_transferred: '銀行沒有轉出，自動重轉', retry_limit: '重轉 3 次都沒有成功' }

function show(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '（空）'
  if (key === 'open_hour' || key === 'close_hour' || key === 'start_hour' || key === 'end_hour') return formatHour(Number(value))
  if (key === 'price_per_hour') return `$${value}`
  if (key === 'capacity') return `${value} 人`
  if (key === 'is_active') return value ? '啟用' : '停用'
  if (key === 'position') return `第 ${value} 張`
  if (key === 'order') return `第 ${value} 則`
  if (key === 'start_date' || key === 'end_date') return String(value).replaceAll('-', '/')
  if (key === 'starts_at') return String(value).replaceAll('-', '/')
  if (key === 'ends_at') return taipeiDateTime(new Date(Date.parse(`${String(value).replace(' ', 'T')}:00+08:00`) - 60e3).toISOString())
  if (key === 'status') return STATUS_TEXT[String(value)] ?? String(value)
  if (key === 'failure_reason') return REFUND_FAILURE[String(value)] ?? String(value)
  if (key === 'banned_until') return taipeiDateTime(String(value))
  if (key === 'ban_reason') return value === 'cancel_limit' ? '一天內取消太多次' : '未付款累計 3 次'
  if (key === 'unpaid_count') return `${value} 次`
  // 設備一行一項、可以帶圖示代號（12/22）：換成「冷氣（圖示：冷氣）、球拍」，不顯示代號
  if (key === 'equipment') return equipmentText(String(value)) || '（空）'
  return String(value)
}

/**
 * 修改前後 → 一行一行的說明：
 *   修改：「價格（每小時） $300 → $350」
 *   新增（修改前是空的）：「名稱 測試用籃球場」
 *   刪除（修改後是空的）：「原因 地板保養」
 *   修改前後一樣的欄位只寫一次：調整照片順序「照片 側面.png」「位置 第 2 張 → 第 1 張」
 */
export function auditChanges(before: Record<string, unknown> | null, after: Record<string, unknown> | null): string[] {
  // 照上面 FIELD 的順序排（資料庫存的 jsonb 不保證欄位順序，不排的話會出現「日期、原因、結束、開始」）
  const order = Object.keys(FIELD)
  const rank = (k: string) => (order.includes(k) ? order.indexOf(k) : order.length)
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
    .filter(k => !HIDDEN.has(k))
    .sort((a, b) => rank(a) - rank(b))
  return keys.map((k) => {
    const label = FIELD[k] ?? k
    if (before && after) {
      const [from, to] = [show(k, before[k]), show(k, after[k])]
      return from === to ? `${label} ${to}` : `${label} ${from} → ${to}`
    }
    return `${label} ${show(k, (after ?? before)![k])}`
  })
}
