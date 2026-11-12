// 目前是誰在操作。所有 API 都從這裡問，之後接上 LINE 登入只要改這一個檔。
//
// ⚠ 現在是開發用的假登入：前端按「登入」會設一個 dev_login 的 Cookie（app/composables/useMe.ts），
//   這裡看到它就當成範例資料裡的「王小明」（supabase/seed.sql，line_user_id = dev-customer）。
//   只在開發模式有效；正式環境一律當成沒登入，所以假登入不會跟著上線。
//   接上 LINE 登入後改成驗證登入憑證 Cookie、比對 users.token_version（04 第三章（一）2）。
import type { H3Event } from 'h3'

export const DEV_LOGIN_COOKIE = 'dev_login'
const DEV_LINE_USER_ID = 'dev-customer'

let devUserId: number | null | undefined // undefined＝還沒查過

/** 目前登入的使用者編號；沒登入回 null */
export async function currentUserId(event: H3Event): Promise<number | null> {
  if (!import.meta.dev) return null
  if (getCookie(event, DEV_LOGIN_COOKIE) !== 'yes') return null
  if (devUserId === undefined) {
    const { data, error } = await useDb().from('users').select('id').eq('line_user_id', DEV_LINE_USER_ID).maybeSingle()
    if (error) dbError('currentUserId', error)
    devUserId = data?.id ?? null
  }
  return devUserId
}
