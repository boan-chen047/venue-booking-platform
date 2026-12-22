// 登入相關的三種 Cookie，內容都是用 SESSION_SECRET 簽過的 JWT（改一個字驗證就不會過）。
// 三種都是 httpOnly：網頁上的 JavaScript 讀不到，就算網站被插入惡意程式也偷不走（02 資安）。
//
//   session    登入憑證。已完成註冊的人才有。30 天。
//   signup     「LINE 登入成功、但還沒完成第一次登入」的暫存身分。30 分鐘。
//              這時資料庫還沒有這個人的帳號，按「不同意」或填到一半離開都不會留下資料（A1、A1-Q3）。
//   line_oauth 導去 LINE 登入前記下的 state、nonce 和要導回的頁面。10 分鐘。
import type { H3Event } from 'h3'
import { SignJWT, jwtVerify } from 'jose'

const SESSION_COOKIE = 'session'
const SIGNUP_COOKIE = 'signup'
const OAUTH_COOKIE = 'line_oauth'

/** 登入能維持 30 天：預約最遠是 30 天後，訂完到上場前不用重新登入（11/12 決定） */
const SESSION_SECONDS = 60 * 60 * 24 * 30
const SIGNUP_SECONDS = 60 * 30
const OAUTH_SECONDS = 60 * 10

export interface SessionClaims { userId: number, tokenVersion: number }
export interface SignupClaims { lineUserId: string, lineDisplayName: string }
export interface OauthClaims { state: string, nonce: string, redirect: string }

let secretKey: Uint8Array | undefined
function secret(): Uint8Array {
  if (secretKey) return secretKey
  const value = process.env.SESSION_SECRET
  if (!value || value.length < 32) {
    throw createError({ statusCode: 500, statusMessage: 'SERVER_MISCONFIGURED', message: '缺少環境變數 SESSION_SECRET（至少 32 個字元），請照 .env.example 設定' })
  }
  return (secretKey = new TextEncoder().encode(value))
}

/** SESSION_SECRET 本身（LINE 編號的雜湊值拿它加上用途標籤當密鑰，lineIdHash.ts）。沒設定時一樣丟 SERVER_MISCONFIGURED */
export function sessionSecret(): string {
  secret()
  return process.env.SESSION_SECRET!
}

// purpose：三種 Cookie 用同一把密鑰簽，所以在內容裡記下用途，驗證時比對，
// 不然有人可以把 signup 的內容搬去當 session 用。
async function sign(purpose: string, claims: Record<string, unknown>, seconds: number): Promise<string> {
  return new SignJWT({ ...claims, purpose })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${seconds}s`)
    .sign(secret())
}

async function verify(purpose: string, token: string | undefined): Promise<Record<string, unknown> | null> {
  if (!token) return null
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ['HS256'] })
    return payload.purpose === purpose ? payload : null
  }
  catch {
    // 過期、被改過、格式不對，都當成沒有
    return null
  }
}

function cookieOptions(seconds: number) {
  return {
    httpOnly: true,
    // 正式環境只走 HTTPS；本機開發是 http，設了 Secure 瀏覽器就不會存
    secure: !import.meta.dev,
    // lax：從 LINE 導回來時要帶得到 Cookie，但別的網站偷偷送出的 POST 不會帶
    sameSite: 'lax' as const,
    path: '/',
    maxAge: seconds,
  }
}

// ───────── session：登入憑證 ─────────
export async function setSession(event: H3Event, claims: SessionClaims) {
  setCookie(event, SESSION_COOKIE, await sign('session', { ...claims }, SESSION_SECONDS), cookieOptions(SESSION_SECONDS))
}
export async function readSession(event: H3Event): Promise<SessionClaims | null> {
  const p = await verify('session', getCookie(event, SESSION_COOKIE))
  return p && typeof p.userId === 'number' && typeof p.tokenVersion === 'number'
    ? { userId: p.userId, tokenVersion: p.tokenVersion }
    : null
}

export function clearLoginCookie(event: H3Event) {
  deleteCookie(event, SESSION_COOKIE, { path: '/' })
}

// ───────── signup：還沒完成第一次登入 ─────────
export async function setSignup(event: H3Event, claims: SignupClaims) {
  setCookie(event, SIGNUP_COOKIE, await sign('signup', { ...claims }, SIGNUP_SECONDS), cookieOptions(SIGNUP_SECONDS))
}
export async function readSignup(event: H3Event): Promise<SignupClaims | null> {
  const p = await verify('signup', getCookie(event, SIGNUP_COOKIE))
  return p && typeof p.lineUserId === 'string' && typeof p.lineDisplayName === 'string'
    ? { lineUserId: p.lineUserId, lineDisplayName: p.lineDisplayName }
    : null
}

// ───────── line_oauth：去 LINE 登入的路上 ─────────
export async function setOauth(event: H3Event, claims: OauthClaims) {
  setCookie(event, OAUTH_COOKIE, await sign('line_oauth', { ...claims }, OAUTH_SECONDS), cookieOptions(OAUTH_SECONDS))
}
export async function readOauth(event: H3Event): Promise<OauthClaims | null> {
  const p = await verify('line_oauth', getCookie(event, OAUTH_COOKIE))
  return p && typeof p.state === 'string' && typeof p.nonce === 'string' && typeof p.redirect === 'string'
    ? { state: p.state, nonce: p.nonce, redirect: p.redirect }
    : null
}
export function clearOauth(event: H3Event) {
  deleteCookie(event, OAUTH_COOKIE, { path: '/' })
}

/** 登出：三種 Cookie 都清掉 */
export function clearLogin(event: H3Event) {
  for (const name of [SESSION_COOKIE, SIGNUP_COOKIE, OAUTH_COOKIE]) deleteCookie(event, name, { path: '/' })
}
/** 完成註冊後，暫存身分就用不到了 */
export function clearSignup(event: H3Event) {
  deleteCookie(event, SIGNUP_COOKIE, { path: '/' })
}
