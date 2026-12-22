// 場地的設備：每一項可以配一個圖示（12/22 使用者要求，從內建的圖示挑；注意事項不配圖示）。
// 資料表照舊是一段文字、一行一項，不用改資料庫：要配圖示的那一行前面多寫圖示代號和「|」，例如
//   aircon|冷氣
//   球拍 4 支可借          ← 沒寫代號的照舊，畫面用打勾
// 只認得下面清單裡的代號：不認得的（或文字裡本來就有「|」）整行當成文字，不會吃掉內容。
// 圖示的樣子在 app/components/EquipmentIcon.vue（藍色線條圖示，跟設計稿同一套）。

/** 可以挑的圖示：代號、後台選單上的名稱。順序就是選單的順序；check 是預設的打勾 */
export const EQUIPMENT_ICONS = [
  { key: 'check', label: '打勾（一般）' },
  { key: 'aircon', label: '冷氣' },
  { key: 'fan', label: '電扇' },
  { key: 'heater', label: '暖氣' },
  { key: 'light', label: '燈光' },
  { key: 'racket', label: '球拍' },
  { key: 'net', label: '球網' },
  { key: 'ball', label: '球' },
  { key: 'goal', label: '球門' },
  { key: 'fitness', label: '健身器材' },
  { key: 'scoreboard', label: '計分板' },
  { key: 'timer', label: '計時器' },
  { key: 'water', label: '飲水機' },
  { key: 'vending', label: '販賣機、飲料' },
  { key: 'shower', label: '淋浴間' },
  { key: 'toilet', label: '廁所' },
  { key: 'locker', label: '置物櫃' },
  { key: 'changing', label: '更衣室' },
  { key: 'rest', label: '休息區' },
  { key: 'parking', label: '停車場' },
  { key: 'bike', label: '腳踏車停放' },
  { key: 'accessible', label: '無障礙' },
  { key: 'wifi', label: 'Wi-Fi' },
  { key: 'outlet', label: '插座、充電' },
  { key: 'speaker', label: '音響' },
  { key: 'mic', label: '麥克風' },
  { key: 'projector', label: '投影機' },
  { key: 'screen', label: '螢幕、電視' },
  { key: 'whiteboard', label: '白板' },
  { key: 'cctv', label: '監視器' },
  { key: 'firstaid', label: '急救箱' },
  { key: 'rental', label: '器材租借' },
] as const

export type EquipmentIconKey = (typeof EQUIPMENT_ICONS)[number]['key']

export interface EquipmentItem {
  /** 圖示代號；check 是沒選（打勾） */
  icon: EquipmentIconKey
  text: string
}

const KEYS = new Set<string>(EQUIPMENT_ICONS.map(i => i.key))
const LABELS = new Map<string, string>(EQUIPMENT_ICONS.map(i => [i.key, i.label]))

/** 圖示的名稱（後台選單、操作紀錄用） */
export function equipmentIconLabel(key: string): string {
  return LABELS.get(key) ?? key
}

/** 資料表的一段文字 → 每一項的圖示和文字；空行跳過 */
export function parseEquipment(raw: string | null | undefined): EquipmentItem[] {
  return (raw ?? '').split('\n').map((line) => {
    const t = line.trim()
    const bar = t.indexOf('|')
    const key = bar > 0 ? t.slice(0, bar).trim() : ''
    if (KEYS.has(key)) return { icon: key as EquipmentIconKey, text: t.slice(bar + 1).trim() }
    return { icon: 'check' as const, text: t }
  }).filter(i => i.text !== '')
}

/** 每一項 → 存進資料表的文字；打勾的不寫代號（跟以前的資料一樣），沒填文字的跳過，文字裡的換行換成空白 */
export function serializeEquipment(items: { icon: string, text: string }[]): string {
  return items
    .map(i => ({ icon: KEYS.has(i.icon) ? i.icon : 'check', text: i.text.replace(/\s*\n\s*/g, ' ').trim() }))
    .filter(i => i.text !== '')
    .map(i => (i.icon === 'check' ? i.text : `${i.icon}|${i.text}`))
    .join('\n')
}

/** 操作紀錄上的設備：「冷氣（圖示：冷氣）、球拍 4 支可借」；打勾的不寫圖示 */
export function equipmentText(raw: string | null | undefined): string {
  return parseEquipment(raw).map(i => (i.icon === 'check' ? i.text : `${i.text}（圖示：${equipmentIconLabel(i.icon)}）`)).join('、')
}
