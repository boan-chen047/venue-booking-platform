// GET /api/auth/line/callback：LINE 登入完成後回到這裡（04 API 表 A1、循序圖 1 的第 5～最後）。
// 驗證是本人發起的 → 跟 LINE 換 token → 驗證 ID token → 找帳號、發登入憑證 → 導回原本的頁面。
import { timingSafeEqual } from 'node:crypto'

// LINE 驗證 ID token 後回傳的內容（只列用到的）
interface LineIdToken { sub: string, name?: string }

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b)
  // timingSafeEqual：比對花的時間跟內容無關，別人沒辦法用「回應快慢」一個字一個字猜出 state
  return x.length === y.length && timingSafeEqual(x, y)
}

export default defineEventHandler(async (event) => {
  const q = getQuery(event)
  const oauth = await readOauth(event)
  clearOauth(event) // 不管成功失敗，state 只能用一次
  const backTo = oauth?.redirect ?? '/'

  // 顧客在 LINE 登入頁按「取消」：LINE 會帶 error 回來。回到原本的頁面，還是訪客（A1）
  if (typeof q.error === 'string') return sendRedirect(event, backTo)

  // state 對不上：不是從我們這裡發起的登入，或已經超過 10 分鐘。不處理，回原本的頁面
  if (!oauth || typeof q.state !== 'string' || typeof q.code !== 'string' || !sameText(q.state, oauth.state)) {
    return sendRedirect(event, backTo)
  }

  const channelId = process.env.LINE_LOGIN_CHANNEL_ID!
  const channelSecret = process.env.LINE_LOGIN_CHANNEL_SECRET!

  // LINE 很慢或沒回應時不要一直卡著：每個請求最多等 10 秒，逾時就跟驗證失敗一樣回原本的頁面（12/03 檢查 R4-07）。
  // 失敗後的提示與防止一直導回 LINE 是另一項（R4-07 後半，排進之後的方案）
  const LINE_TIMEOUT_MS = 10_000
  let line: LineIdToken
  try {
    // 1. 用 code 換 token。要用 channel secret，所以只能在後端做
    const token = await $fetch<{ id_token: string }>('https://api.line.me/oauth2/v2.1/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: q.code,
        redirect_uri: `${siteOrigin(event)}/api/auth/line/callback`, // 要跟導去 LINE 時帶的一樣
        client_id: channelId,
        client_secret: channelSecret,
      }).toString(),
      timeout: LINE_TIMEOUT_MS,
    })
    // 2. 請 LINE 驗證 ID token：簽章、發給誰（client_id）、有沒有過期、nonce 是不是這一次的
    line = await $fetch<LineIdToken>('https://api.line.me/oauth2/v2.1/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ id_token: token.id_token, client_id: channelId, nonce: oauth.nonce }).toString(),
      timeout: LINE_TIMEOUT_MS,
    })
  }
  catch (e) {
    // 換 token 或驗證失敗（code 過期、被重複使用、設定錯誤）。只記在伺服器紀錄，不把細節給前端
    console.error('[line-login] 驗證失敗：', (e as { data?: unknown, message?: string }).data ?? (e as Error).message)
    return sendRedirect(event, backTo)
  }
  if (!line.sub) return sendRedirect(event, backTo)

  return sendRedirect(event, await completeLogin(event, { userId: line.sub, displayName: line.name ?? '' }, backTo))
})
