// 「確認是哪個 LINE 使用者」之後要做的事。真的 LINE 登入（/api/auth/line/callback）和
// 開發用的登入入口（/api/auth/dev-login）都呼叫這裡，所以兩條路之後的行為完全一樣（04 循序圖 1）。
import type { H3Event } from 'h3'
import { WELCOME_PATH } from '#shared/utils/paths'

/**
 * @param line LINE 的使用者編號和名稱（已經驗證過）
 * @param redirect 登入後要回到哪一頁（已經用 safeRedirect 檢查過）
 * @returns 要把瀏覽器導去哪裡
 */
export async function completeLogin(event: H3Event, line: { userId: string, displayName: string }, redirect: string): Promise<string> {
  const db = useDb()
  const { data: user, error } = await db.from('users')
    .select('id, name, phone, token_version, deletion_requested_at, is_line_friend')
    .eq('line_user_id', line.userId).maybeSingle()
  if (error) dbError('completeLogin.find', error)

  // 找不到，或資料沒填完：還沒完成第一次登入。
  // 這時不建立帳號，只把 LINE 身分暫存在 Cookie；填完姓名電話送出時才建立（PUT /api/me/profile）。
  // 所以按「不同意」或填到一半離開，資料庫不會留下任何資料，下次從隱私權說明重新開始（A1、A1-Q3）。
  if (!user || !user.name || !user.phone) {
    // 同一個瀏覽器可能還登入著另一個帳號：先清掉，不然會直接用到那個帳號，也進不了註冊頁（12/22 專案檢查）
    clearLoginCookie(event)
    await setSignup(event, { lineUserId: line.userId, lineDisplayName: line.displayName })
    return `${WELCOME_PATH}?redirect=${encodeURIComponent(redirect)}`
  }

  // 老顧客。LINE 名稱可能改過，順手更新；
  // 刪除申請中（30 天反悔期）再登入＝取消刪除（A2 規則 3），申請時先存的雜湊值也不用留了
  const { error: updateError } = await db.from('users')
    .update({ line_display_name: line.displayName, ...(user.deletion_requested_at && { deletion_requested_at: null, line_id_hash: null }) })
    .eq('id', user.id)
  if (updateError) dbError('completeLogin.update', updateError)
  await syncLineFriend({ id: user.id, lineUserId: line.userId, isFriend: user.is_line_friend })

  clearSignup(event)
  await setSession(event, { userId: user.id, tokenVersion: user.token_version })
  return redirect
}

/** 這個網站自己的網址（https://xxx.vercel.app 或 http://localhost:3000）。
 *  Vercel 前面有一層代理，要看代理轉送的標頭才拿得到真正的網域和 https */
export function siteOrigin(event: H3Event): string {
  return getRequestURL(event, { xForwardedHost: true, xForwardedProto: true }).origin
}
