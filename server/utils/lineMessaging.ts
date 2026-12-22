// 呼叫 LINE Messaging API（官方帳號）：推播一則訊息、查某個人是不是好友。04 循序圖 5、E2。
//
// 開發模式（pnpm dev、BDD）一律不連到 LINE：推播記在測試替身裡（testDoubles.ts），不會真的傳給任何人。
// 正式環境要設 LINE_MESSAGING_CHANNEL_ACCESS_TOKEN；沒設就不推、不查，不影響付款和登入。

const API = 'https://api.line.me/v2/bot'
/** 推播最多等多久。付款成功時立刻推的那一則，顧客和綠界都在等，不能太久；沒送成功的有排程重試 */
const PUSH_TIMEOUT_MS = 5000
/** 登入時查好友狀態最多等多久：查不到就照原本的，不要拖住登入 */
const PROFILE_TIMEOUT_MS = 3000

export interface LinePush {
  /** 收件人的 LINE userId */
  to: string
  messages: object[]
  /** X-Line-Retry-Key：同一把 key 不管送幾次，LINE 只會推一次（24 小時內） */
  retryKey: string
}

export type PushResult = { ok: true } | { ok: false, error: string }

function accessToken(): string | null {
  return process.env.LINE_MESSAGING_CHANNEL_ACCESS_TOKEN || null
}

/** 現在能不能推播：正式環境要設好金鑰；開發模式用替身，一律可以 */
export function canPushLine(): boolean {
  return Boolean(testDoubles()) || accessToken() !== null
}

/** 推播失敗的原因，後台「排程紀錄」直接顯示 */
export function pushErrorText(status: number, message = ''): string {
  if (status === 401 || status === 403) return 'LINE 金鑰不對或已經失效'
  if (status === 429) return message.includes('monthly limit') ? 'LINE 這個月的推播則數用完了' : 'LINE 說推播太頻繁'
  if (status === 400) return 'LINE 不接受這則訊息（收件人不存在或內容有誤）'
  return `LINE 回錯誤（${status}）`
}

/** 推播一則。不會丟錯：失敗把原因回傳，由呼叫的人記下來 */
export async function pushLine(push: LinePush): Promise<PushResult> {
  const doubles = testDoubles()
  let status: number
  let message = ''
  if (doubles) {
    status = fakePush(doubles.line, push)
  }
  else {
    const token = accessToken()
    if (!token) return { ok: false, error: '還沒設定 LINE 推播的金鑰' }
    try {
      const r = await fetch(`${API}/message/push`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'authorization': `Bearer ${token}`, 'x-line-retry-key': push.retryKey },
        body: JSON.stringify({ to: push.to, messages: push.messages }),
        signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      })
      status = r.status
      if (!r.ok) message = ((await r.json().catch(() => null)) as { message?: string } | null)?.message ?? ''
    }
    catch {
      return { ok: false, error: 'LINE 沒有回應' }
    }
  }
  // 409：這把 key 之前已經送成功了（上次其實有送到，只是我們沒收到回應），不用再送
  if ((status >= 200 && status < 300) || status === 409) return { ok: true }
  return { ok: false, error: pushErrorText(status, message) }
}

/**
 * 這個人現在是不是官方帳號好友：查得到個人檔案就當作是，404 就不是。
 * 例外：沒加好友、但傳過訊息給官方帳號的人也查得到（LINE 文件），會被當成好友，提醒可能送不到。人數很少，先不處理
 * 沒設金鑰、LINE 沒回應或回其他錯誤 → null（不知道，照原本記的）
 */
export async function fetchLineFriend(lineUserId: string): Promise<boolean | null> {
  const doubles = testDoubles()
  if (doubles) return doubles.line.friends.get(lineUserId) ?? null
  const token = accessToken()
  if (!token) return null
  try {
    const r = await fetch(`${API}/profile/${encodeURIComponent(lineUserId)}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(PROFILE_TIMEOUT_MS),
    })
    if (r.ok) return true
    if (r.status === 404) return false
    console.error('[line] 查好友狀態失敗：', r.status)
    return null
  }
  catch (e) {
    console.error('[line] 查好友狀態失敗：', (e as Error).message)
    return null
  }
}

/**
 * 登入、完成註冊時跟 LINE 對一次好友狀態，跟記的不一樣就更新，回傳最新的狀態。
 * 平常靠 LINE 的通知（/api/webhooks/line），但先加好友、之後才註冊的人，通知來的時候還沒有帳號，會漏掉（12/22）。
 * 查不到或寫不進去都照原本的，不能因為這個擋住登入
 */
export async function syncLineFriend(user: { id: number, lineUserId: string, isFriend: boolean }): Promise<boolean> {
  const now = await fetchLineFriend(user.lineUserId)
  if (now === null || now === user.isFriend) return user.isFriend
  const { error } = await useDb().from('users').update({ is_line_friend: now }).eq('id', user.id)
  if (!error) return now
  console.error('[line] 更新好友狀態失敗：', error.message)
  return user.isFriend
}
