// 場地照片（D1 規則 5、migration 018）：前後端共用的限制、Storage 的路徑和檔名。
//
// 照片放在 Supabase Storage 的公開儲存空間 venue-photos，路徑是 venues/{場地編號}/{亂數}_{檔名}.{副檔名}：
//   * 亂數（12 個十六進位字）：同一個場地上傳兩張同名的照片也不會蓋掉
//   * 檔名：管理者上傳時的原始檔名，用 base64url 編碼（Storage 的路徑只收英數和少數符號，「正面.jpg」直接放會被拒絕）。
//     後台照片列表、操作紀錄都要顯示「正面.jpg」，從網址就解得回來，不用另外存一個欄位
// 資料庫只存公開網址（venues.photo_urls），順序就是畫面上的順序，第一張當卡片照片。

/** Storage 的儲存空間名稱（migration 018 建的） */
export const PHOTO_BUCKET = 'venue-photos'
/**
 * 每張最大 4.5MB：4.5 × 1024 × 1024 = 4718592 位元組，跟儲存空間的 file_size_limit 一樣（migration 020）。
 * D1-Q2 原本是 5MB，12/01 需求方決定改成 4.5MB，跟 Vercel 一次請求的上限一樣
 */
export const PHOTO_MAX_BYTES = 4.5 * 1024 * 1024
/** 每個場地最多幾張（D1-Q2，資料表的 check 也是 5） */
export const PHOTO_MAX_COUNT = 5
/** 收的格式（11/30 補 WebP）→ 副檔名 */
export const PHOTO_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

/** 管理者看到的錯誤訊息（D1 情境的文字），前端先擋、後端再擋都用這幾句 */
export const PHOTO_MESSAGES = {
  type: '只能上傳 JPG、PNG 或 WebP',
  size: '每張照片要在 4.5MB 以內',
  limit: '每個場地最多 5 張照片',
} as const

/** 檔名最多保留幾個字（太長的路徑 Storage 會拒絕） */
const NAME_MAX = 60

function toBase64Url(text: string): string {
  let binary = ''
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(code: string): string {
  const binary = atob(code.replace(/-/g, '+').replace(/_/g, '/'))
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, c => c.charCodeAt(0)))
}

/** 上傳時的路徑：venues/{場地編號}/{亂數}_{base64url(檔名)}.{副檔名} */
export function photoPath(venueId: number, fileName: string, type: string, random: string): string {
  const ext = PHOTO_TYPES[type]
  if (!ext) throw new Error(`不收的格式：${type}`)
  const name = [...fileName.trim()].slice(0, NAME_MAX).join('') || `照片.${ext}`
  return `venues/${venueId}/${random}_${toBase64Url(name)}.${ext}`
}

/** 這個場地的照片路徑長這樣才收（擋掉亂帶的路徑，例如別的場地的、或不是我們產生的） */
export function isPhotoPathOf(venueId: number, path: string): boolean {
  return new RegExp(`^venues/${venueId}/[0-9a-f]{12}_[A-Za-z0-9_-]{1,${NAME_MAX * 6}}\\.(jpg|png|webp)$`).test(path)
}

/**
 * 用檔案開頭幾個位元組認出真正的格式（JPG：FF D8 FF；PNG：89 50 4E 47 0D 0A 1A 0A；WebP：RIFF＿＿＿＿WEBP）。
 * Storage 擋格式只看上傳時說的 Content-Type，改副檔名或亂報的檔案擋不住，所以加進場地前後端再讀開頭確認一次。
 * 認不出來回 null。至少要 12 個位元組（WebP 的標記在第 9～12 個）
 */
export function detectPhotoType(head: Uint8Array): string | null {
  const starts = (sig: number[], at = 0) => sig.every((b, i) => head[at + i] === b)
  if (starts([0xFF, 0xD8, 0xFF])) return 'image/jpeg'
  if (starts([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])) return 'image/png'
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp'
  return null
}

/** 公開網址裡 venue-photos/ 後面那段路徑；不是我們儲存空間的網址回 null */
export function photoPathFromUrl(url: string): string | null {
  const marker = `/storage/v1/object/public/${PHOTO_BUCKET}/`
  const i = url.indexOf(marker)
  if (i < 0) return null
  try {
    return decodeURIComponent(url.slice(i + marker.length).split('?')[0]!)
  }
  catch {
    return null // 網址裡有壞掉的 %XX
  }
}

/** 照片網址 → 上傳時的檔名（「正面.jpg」）；解不出來（舊資料、別的網址）就回「照片」 */
export function photoName(url: string): string {
  const file = (photoPathFromUrl(url) ?? url).split('/').at(-1) ?? ''
  const m = file.match(/^[0-9a-f]{12}_([A-Za-z0-9_-]*)\.(?:jpg|png|webp)$/)
  if (!m) return '照片'
  try {
    return fromBase64Url(m[1]!) || '照片'
  }
  catch {
    return '照片'
  }
}
