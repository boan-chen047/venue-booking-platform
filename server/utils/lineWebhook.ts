// LINE 官方帳號（Messaging API）送來的通知：顧客加入好友（follow）或封鎖（unfollow）時，記下 is_line_friend（A1 規則 2、5；E2 只推給好友）。
// 04 循序圖 5。LINE 每次送來都帶 x-line-signature：用 channel secret 對原始內容算 HMAC-SHA256、再轉 base64，對得上才是 LINE 送的。
//
// 為什麼認得出是哪位會員：同一個 provider 底下，LINE Login 和官方帳號拿到的 userId 是同一個（12/21 確認兩個 channel 在同一個 provider）。
import { createHmac, timingSafeEqual } from 'node:crypto'

/** 本機開發、BDD 沒設 LINE_MESSAGING_CHANNEL_SECRET 時用的假密鑰（正式環境沒設就不收通知） */
export const DEV_LINE_CHANNEL_SECRET = 'dev-line-channel-secret'

/** 官方帳號的 channel secret。正式環境沒設 → null（webhook 回 503）；開發模式沒設 → 用假的，BDD 用同一把簽 */
export function lineChannelSecret(): string | null {
  const value = process.env.LINE_MESSAGING_CHANNEL_SECRET
  if (value) return value
  return import.meta.dev ? DEV_LINE_CHANNEL_SECRET : null
}

/** 算 LINE 的簽章：base64(HMAC-SHA256(secret, 原始內容)) */
export function lineSignature(raw: string, secret: string): string {
  return createHmac('sha256', secret).update(raw, 'utf8').digest('base64')
}

/** 簽章對不對。用固定時間比對，不讓人從回應時間猜出正確的簽章 */
export function verifyLineSignature(raw: string, signature: string | undefined, secret: string): boolean {
  if (!signature) return false
  const expected = Buffer.from(lineSignature(raw, secret))
  const actual = Buffer.from(signature)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

export interface FriendChange {
  lineUserId: string
  isFriend: boolean
}

/**
 * 從通知內容找出誰加了好友、誰封鎖了。
 * 一次通知可能有好幾個事件，照順序處理；同一個人先封鎖又加回來，以最後一個為準。
 * 其他事件（訊息、群組…）不管；格式不對的回空陣列。
 */
export function friendChanges(body: unknown): FriendChange[] {
  const events = (body as { events?: unknown })?.events
  if (!Array.isArray(events)) return []
  const latest = new Map<string, boolean>()
  for (const e of events as Array<{ type?: unknown, source?: { type?: unknown, userId?: unknown } }>) {
    if (e?.type !== 'follow' && e?.type !== 'unfollow') continue
    const userId = e.source?.userId
    if (e.source?.type !== 'user' || typeof userId !== 'string' || !userId) continue
    // 先刪再設：Map 的順序變成「最後一次出現」的順序
    latest.delete(userId)
    latest.set(userId, e.type === 'follow')
  }
  return [...latest].map(([lineUserId, isFriend]) => ({ lineUserId, isFriend }))
}
