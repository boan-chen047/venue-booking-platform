// POST /api/webhooks/line：LINE 官方帳號的通知（04 API 表、循序圖 5）。
// 顧客加入好友 → is_line_friend = true；封鎖 → false。其他事件不處理，照樣回 200（LINE 收到 200 才算送達）。
//   0 超過 1 MB 的直接拒絕（這個網址不用登入，誰都能打；follow、unfollow 一個事件不到 1 KB）
//   1 簽章不對 → 400，不處理（可能是假的請求）
//   2 照順序更新；寫資料庫失敗回 500
// 在 LINE 後台按「Verify」時，LINE 送來的是沒有事件的通知，簽章正確就回 200。
// 還沒註冊的人（例如刪除帳號後個資已清空）找不到對應的會員，就不更新。
import { friendChanges, lineChannelSecret, verifyLineSignature } from '~~/server/utils/lineWebhook'

const MAX_BODY_BYTES = 1024 * 1024

export default defineEventHandler(async (event) => {
  const secret = lineChannelSecret()
  if (!secret) {
    console.error('[line] 沒有設定 LINE_MESSAGING_CHANNEL_SECRET，收不到加入好友的通知')
    throw createError({ statusCode: 503, statusMessage: 'LINE_NOT_CONFIGURED' })
  }

  // 0
  if (Number(getRequestHeader(event, 'content-length') ?? 0) > MAX_BODY_BYTES) {
    throw createError({ statusCode: 413, statusMessage: 'PAYLOAD_TOO_LARGE' })
  }
  const raw = (await readRawBody(event, 'utf8')) ?? ''
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) throw createError({ statusCode: 413, statusMessage: 'PAYLOAD_TOO_LARGE' })

  // 1
  if (!verifyLineSignature(raw, getRequestHeader(event, 'x-line-signature'), secret)) {
    throw createError({ statusCode: 400, statusMessage: 'BAD_SIGNATURE' })
  }

  let body: unknown
  try {
    body = JSON.parse(raw)
  }
  catch {
    throw createError({ statusCode: 400, statusMessage: 'BAD_JSON' })
  }

  // 2
  const db = useDb()
  for (const change of friendChanges(body)) {
    const { error } = await db.from('users').update({ is_line_friend: change.isFriend }).eq('line_user_id', change.lineUserId)
    if (error) dbError('line.friend', error)
  }
  return { ok: true }
})
