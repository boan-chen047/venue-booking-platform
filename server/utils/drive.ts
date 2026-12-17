// Google Drive（E4 資料備份，04 循序圖 6）。
//
// 授權：用場館的 Google 帳號（12/10 決定用使用者自己的 Gmail）授權一次拿到 refresh token，存在環境變數
// GOOGLE_CLIENT_ID、GOOGLE_CLIENT_SECRET、GOOGLE_REFRESH_TOKEN（由需求方設定，程式裡不寫值）；每次用它換 access token。
// 權限只有 drive.file：只碰得到這個程式自己建立的資料夾和檔案，看不到雲端硬碟裡原本的東西。
//
// 放在哪：我的雲端硬碟／場地預約平台備份／2026／11／2026-11-05.csv（月報表放在那個月的資料夾）。
// 資料夾和檔案都用 appProperties 找，不靠名稱：appProperties 是只有這個程式看得到的標籤，
// 使用者改資料夾名稱、在我的雲端硬碟裡搬位置都還找得到（12/10 跟使用者說好）。
//   根資料夾 venueBackup=root；年 venueBackup=year、year=2026；月 venueBackup=month、month=2026-11
//   每日備份 venueBackup=daily、period=2026-11-05；月報表 venueBackup=monthly、period=2026-11
// 同一天（同一個月）已經有檔案就覆蓋內容，Drive 上只有一份（重新備份，E4 情境）。
//
// 開發模式（BDD）一律用記憶體裡的假 Drive（server/utils/testDoubles.ts），不會真的上傳到正式的雲端硬碟。

const API = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3'
const FOLDER = 'application/vnd.google-apps.folder'
const ROOT_NAME = '場地預約平台備份'

/** 備份失敗的原因，直接寫進備份紀錄、顯示在後台「排程紀錄」 */
export class DriveError extends Error {}

export type BackupKind = 'daily' | 'monthly'

export interface DriveFile {
  kind: BackupKind
  /** 每日是 YYYY-MM-DD，月報表是 YYYY-MM */
  period: string
  name: string
  csv: string
}

export interface Drive {
  /** 上傳（同一個 kind＋period 已經有就覆蓋），回傳檔案 ID */
  save: (file: DriveFile) => Promise<string>
  /** 刪掉期間早於 cutoff（YYYY-MM-DD）的備份檔，回傳刪了幾個 */
  purgeBefore: (cutoff: string) => Promise<number>
}

/** 開發模式用假 Drive；正式環境用真的 */
export function useDrive(): Drive {
  const doubles = testDoubles()
  return doubles ? fakeDrive(doubles.drive) : googleDrive()
}

// ─────────────── 真的 Google Drive ───────────────

let cached: { token: string, until: number } | null = null

async function accessToken(): Promise<string> {
  if (cached && Date.now() < cached.until) return cached.token
  const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret, GOOGLE_REFRESH_TOKEN: refresh } = process.env
  if (!id || !secret || !refresh) throw new DriveError('缺少 Google 授權的環境變數，請照 .env.example 設定')
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null)
  if (!r) throw new DriveError('Google 沒有回應，請稍後重新備份')
  const body = await r.json().catch(() => ({})) as { access_token?: string, expires_in?: number, error?: string }
  // invalid_grant：refresh token 失效（改了 Google 密碼、撤銷了授權、應用程式還在「測試中」7 天到期）
  if (!r.ok || !body.access_token) throw new DriveError(body.error === 'invalid_grant' ? '授權失效，要重新授權' : `Google 授權失敗：${body.error ?? r.status}`)
  // 提早 5 分鐘換新的
  cached = { token: body.access_token, until: Date.now() + ((body.expires_in ?? 3600) - 300) * 1000 }
  return cached.token
}

/** 呼叫 Drive API；錯誤換成看得懂的原因 */
async function call<T>(url: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(url, {
    ...init,
    headers: { ...init.headers, authorization: `Bearer ${await accessToken()}` },
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null)
  if (!r) throw new DriveError('Google Drive 沒有回應，請稍後重新備份')
  if (r.status === 204) return undefined as T
  const body = await r.json().catch(() => ({})) as { error?: { message?: string, errors?: { reason?: string }[] } }
  if (!r.ok) {
    const reason = body.error?.errors?.[0]?.reason
    if (reason === 'storageQuotaExceeded') throw new DriveError('儲存空間已滿')
    if (r.status === 401) { cached = null; throw new DriveError('授權失效，要重新授權') }
    throw new DriveError(`Google Drive 回錯誤：${r.status} ${body.error?.message ?? ''}`.trim())
  }
  return body as T
}

/** appProperties 的查詢條件：每一組 key=value 都要符合；不含垃圾桶裡的 */
function query(props: Record<string, string>, folder: boolean): string {
  const parts = Object.entries(props).map(([k, v]) => `appProperties has { key='${k}' and value='${v}' }`)
  parts.push('trashed = false', folder ? `mimeType = '${FOLDER}'` : `mimeType != '${FOLDER}'`)
  return parts.join(' and ')
}

async function findOne(props: Record<string, string>, folder: boolean): Promise<string | null> {
  const params = new URLSearchParams({ q: query(props, folder), fields: 'files(id)', pageSize: '1', spaces: 'drive' })
  const { files } = await call<{ files: { id: string }[] }>(`${API}/files?${params}`)
  return files[0]?.id ?? null
}

/** 找資料夾，沒有就建（parent 沒給是我的雲端硬碟最上層） */
async function folder(props: Record<string, string>, name: string, parent?: string): Promise<string> {
  const found = await findOne(props, true)
  if (found) return found
  const created = await call<{ id: string }>(`${API}/files?fields=id`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER, appProperties: props, ...(parent && { parents: [parent] }) }),
  })
  return created.id
}

function googleDrive(): Drive {
  return {
    async save(file) {
      const month = file.period.slice(0, 7)
      const root = await folder({ venueBackup: 'root' }, ROOT_NAME)
      const year = await folder({ venueBackup: 'year', year: month.slice(0, 4) }, month.slice(0, 4), root)
      const monthFolder = await folder({ venueBackup: 'month', month }, month.slice(5), year)
      const props = { venueBackup: file.kind, period: file.period }
      const existing = await findOne(props, false)
      const media = { 'content-type': 'text/csv; charset=utf-8' }
      if (existing) {
        await call(`${UPLOAD}/files/${existing}?uploadType=media&fields=id`, { method: 'PATCH', headers: media, body: file.csv })
        return existing
      }
      // 新檔：metadata 和內容一起送（multipart/related）
      const boundary = `venue${Date.now().toString(36)}`
      const meta = JSON.stringify({ name: file.name, mimeType: 'text/csv', parents: [monthFolder], appProperties: props })
      const body = `--${boundary}\r\ncontent-type: application/json; charset=utf-8\r\n\r\n${meta}\r\n--${boundary}\r\ncontent-type: text/csv; charset=utf-8\r\n\r\n${file.csv}\r\n--${boundary}--`
      const created = await call<{ id: string }>(`${UPLOAD}/files?uploadType=multipart&fields=id`, {
        method: 'POST', headers: { 'content-type': `multipart/related; boundary=${boundary}` }, body,
      })
      return created.id
    },

    async purgeBefore(cutoff) {
      let removed = 0
      for (const kind of ['daily', 'monthly'] as const) {
        const limit = kind === 'daily' ? cutoff : cutoff.slice(0, 7)
        let pageToken: string | undefined
        do {
          const params = new URLSearchParams({ q: query({ venueBackup: kind }, false), fields: 'nextPageToken, files(id, appProperties)', pageSize: '200', spaces: 'drive', ...(pageToken && { pageToken }) })
          const page = await call<{ nextPageToken?: string, files: { id: string, appProperties?: { period?: string } }[] }>(`${API}/files?${params}`)
          for (const f of page.files) {
            const period = f.appProperties?.period
            if (period && period < limit) {
              await call(`${API}/files/${f.id}`, { method: 'DELETE' })
              removed++
            }
          }
          pageToken = page.nextPageToken
        } while (pageToken)
      }
      return removed
    },
  }
}

// ─────────────── 開發模式的假 Drive ───────────────

export interface FakeDrive {
  /** kind:period → 檔案；同一個 key 覆蓋，等於 Drive 上只有一份 */
  files: Map<string, DriveFile & { id: string, folder: string }>
  /** 寫每日備份時回這個錯誤（null 是不出錯） */
  failDaily: string | null
  /** 寫任何檔案都回這個錯誤 */
  failAll: string | null
}

function fakeDrive(state: FakeDrive): Drive {
  return {
    async save(file) {
      const failure = state.failAll ?? (file.kind === 'daily' ? state.failDaily : null)
      if (failure) throw new DriveError(failure)
      const key = `${file.kind}:${file.period}`
      const id = state.files.get(key)?.id ?? `fake-${key}`
      state.files.set(key, { ...file, id, folder: `${file.period.slice(0, 4)}/${file.period.slice(5, 7)}` })
      return id
    },
    async purgeBefore(cutoff) {
      let removed = 0
      for (const [key, f] of state.files) {
        if (f.period < (f.kind === 'daily' ? cutoff : cutoff.slice(0, 7))) {
          state.files.delete(key)
          removed++
        }
      }
      return removed
    },
  }
}
