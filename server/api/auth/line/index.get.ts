// GET /api/auth/line?redirect=：導向 LINE 登入（04 API 表 A1、循序圖 1 的第 1～3 步）。
import { randomBytes } from 'node:crypto'
import { safeRedirect } from '#shared/utils/redirect'

export default defineEventHandler(async (event) => {
  const redirect = safeRedirect(getQuery(event).redirect)
  const channelId = process.env.LINE_LOGIN_CHANNEL_ID

  if (!channelId || !process.env.LINE_LOGIN_CHANNEL_SECRET) {
    // 開發時還沒設 LINE 金鑰：改去開發用的登入頁，選一個假的 LINE 使用者
    if (import.meta.dev) return sendRedirect(event, `/dev/login?redirect=${encodeURIComponent(redirect)}`)
    throw createError({ statusCode: 500, statusMessage: 'SERVER_MISCONFIGURED', message: '缺少環境變數 LINE_LOGIN_CHANNEL_ID 或 LINE_LOGIN_CHANNEL_SECRET' })
  }

  // state：LINE 導回來時要原樣帶回，跟 Cookie 裡的比對，確認是同一個人發起的登入（防 CSRF）
  // nonce：會被放進 LINE 發的 ID token，確認那個 token 是這一次登入拿到的，不是被重複使用的
  const state = randomBytes(24).toString('base64url')
  const nonce = randomBytes(24).toString('base64url')
  await setOauth(event, { state, nonce, redirect })

  const url = new URL('https://access.line.me/oauth2/v2.1/authorize')
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: channelId,
    redirect_uri: `${siteOrigin(event)}/api/auth/line/callback`, // 要跟 LINE Developers Console 登記的 Callback URL 一字不差
    state,
    nonce,
    scope: 'profile openid', // profile：名稱；openid：才會發 ID token
  }).toString()
  return sendRedirect(event, url.toString())
})
