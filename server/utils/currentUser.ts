// 目前是誰在操作。所有 API 都從這裡問，登入方式之後怎麼改，其他檔案都不用動。
//
// 三種狀態（對應 GET /api/me 的 state）：
//   guest      訪客，沒登入
//   onboarding 用 LINE 登入了，但還沒完成第一次登入；資料庫裡還沒有帳號
//   member     已完成註冊的顧客或管理者
import type { H3Event } from 'h3'
import type { SignupClaims } from './session'

/** users 資料表裡，判斷權限和顯示會用到的欄位 */
export interface AuthUser {
  id: number
  name: string
  phone: string
  role: 'customer' | 'admin'
  is_line_friend: boolean
  suspended_at: string | null
  suspend_reason: string | null
  banned_until: string | null
  ban_reason: string | null
}

export type Auth =
  | { state: 'guest' }
  | { state: 'onboarding', line: SignupClaims }
  | { state: 'member', user: AuthUser }

const USER_COLUMNS = 'id, name, phone, role, is_line_friend, suspended_at, suspend_reason, banned_until, ban_reason, token_version, deleted_at, deletion_requested_at'

async function resolveAuth(event: H3Event): Promise<Auth> {
  const session = await readSession(event)
  if (session) {
    const { data, error } = await useDb().from('users').select(USER_COLUMNS).eq('id', session.userId).maybeSingle()
    if (error) dbError('resolveAuth', error)
    // 憑證要跟資料庫比對：
    //   token_version 不一樣 → 這個人申請過刪除帳號，所有裝置的舊憑證都失效（04 第三章（一）2）
    //   已刪除、刪除申請中 → 不算登入
    //   姓名或電話是空的 → 資料不完整，不算完成註冊
    if (data && data.token_version === session.tokenVersion && !data.deleted_at && !data.deletion_requested_at && data.name && data.phone) {
      return {
        state: 'member',
        user: {
          id: data.id, name: data.name, phone: data.phone, role: data.role === 'admin' ? 'admin' : 'customer',
          is_line_friend: data.is_line_friend, suspended_at: data.suspended_at, suspend_reason: data.suspend_reason, banned_until: data.banned_until, ban_reason: data.ban_reason,
        },
      }
    }
  }
  const signup = await readSignup(event)
  if (signup) return { state: 'onboarding', line: signup }
  return { state: 'guest' }
}

/** 目前的登入狀態。同一個請求裡問很多次也只查一次資料庫 */
export function getAuth(event: H3Event): Promise<Auth> {
  // event.context 是這一次請求專用的空間，請求結束就丟掉
  const ctx = event.context as { auth?: Promise<Auth> }
  return (ctx.auth ??= resolveAuth(event))
}

/** 目前登入的會員編號；訪客、還沒完成註冊的人回 null。給「登不登入都能看」的 API 用（例如分辨「你的保留」） */
export async function currentUserId(event: H3Event): Promise<number | null> {
  const auth = await getAuth(event)
  return auth.state === 'member' ? auth.user.id : null
}

/** 「顧客」權限的 API 用：要登入，而且已完成第一次登入。不符合就丟出對應的錯誤（04 錯誤代碼表） */
export async function requireMember(event: H3Event): Promise<AuthUser> {
  const auth = await getAuth(event)
  if (auth.state === 'guest') throw createError({ statusCode: 401, statusMessage: 'UNAUTHENTICATED', data: { code: 'UNAUTHENTICATED' } })
  if (auth.state === 'onboarding') throw createError({ statusCode: 403, statusMessage: 'ONBOARDING_REQUIRED', data: { code: 'ONBOARDING_REQUIRED' } })
  return auth.user
}

/** 「管理者」權限的 API 用（/api/admin/ 底下全部）：要登入，而且角色是管理者。顧客回 403 FORBIDDEN */
export async function requireAdmin(event: H3Event): Promise<AuthUser> {
  const user = await requireMember(event)
  if (user.role !== 'admin') throw createError({ statusCode: 403, statusMessage: 'FORBIDDEN', data: { code: 'FORBIDDEN' } })
  return user
}
