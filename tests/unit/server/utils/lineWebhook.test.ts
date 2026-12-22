// LINE 官方帳號通知（A1，12/21）：簽章、加入好友與封鎖事件、密鑰。收通知的 API 在 server/api/webhooks/line.post.test.ts。
import { createHmac } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { friendChanges, lineChannelSecret, lineSignature, verifyLineSignature } from '../../../../server/utils/lineWebhook'

const SECRET = 'test-channel-secret'
const follow = (userId: string, type = 'follow') => ({ type, source: { type: 'user', userId }, timestamp: 1, mode: 'active' })

describe('lineSignature、verifyLineSignature', () => {
  const raw = JSON.stringify({ destination: 'U0', events: [follow('Uaaa')] })

  it('跟 LINE 文件的算法一樣：base64(HMAC-SHA256(channel secret, 原始內容))', () => {
    expect(lineSignature(raw, SECRET)).toBe(createHmac('sha256', SECRET).update(raw).digest('base64'))
  })

  it('簽章正確就通過', () => {
    expect(verifyLineSignature(raw, lineSignature(raw, SECRET), SECRET)).toBe(true)
  })

  it('內容被改過一個字、用別的密鑰簽、沒帶簽章、簽章長度不同，都不通過', () => {
    const good = lineSignature(raw, SECRET)
    expect(verifyLineSignature(raw.replace('Uaaa', 'Uaab'), good, SECRET)).toBe(false)
    expect(verifyLineSignature(raw, lineSignature(raw, 'other-secret'), SECRET)).toBe(false)
    expect(verifyLineSignature(raw, undefined, SECRET)).toBe(false)
    expect(verifyLineSignature(raw, '', SECRET)).toBe(false)
    expect(verifyLineSignature(raw, good.slice(1), SECRET)).toBe(false)
  })

  it('中文內容照 UTF-8 算', () => {
    const zh = JSON.stringify({ events: [{ type: 'message', message: { text: '明天的場次' } }] })
    expect(verifyLineSignature(zh, createHmac('sha256', SECRET).update(Buffer.from(zh, 'utf8')).digest('base64'), SECRET)).toBe(true)
  })
})

describe('friendChanges', () => {
  it('加入好友 → 是好友；封鎖 → 不是好友', () => {
    expect(friendChanges({ events: [follow('Uaaa'), follow('Ubbb', 'unfollow')] })).toEqual([
      { lineUserId: 'Uaaa', isFriend: true },
      { lineUserId: 'Ubbb', isFriend: false },
    ])
  })

  it('同一個人一次通知裡先封鎖又加回來，以最後一個為準', () => {
    expect(friendChanges({ events: [follow('Uaaa', 'unfollow'), follow('Uaaa'), follow('Ubbb')] })).toEqual([
      { lineUserId: 'Uaaa', isFriend: true },
      { lineUserId: 'Ubbb', isFriend: true },
    ])
    expect(friendChanges({ events: [follow('Uaaa'), follow('Ubbb'), follow('Uaaa', 'unfollow')] })).toEqual([
      { lineUserId: 'Ubbb', isFriend: true },
      { lineUserId: 'Uaaa', isFriend: false },
    ])
  })

  it('訊息、群組的事件、沒有 userId 的不管', () => {
    expect(friendChanges({
      events: [
        { type: 'message', source: { type: 'user', userId: 'Uaaa' } },
        { type: 'follow', source: { type: 'group', groupId: 'Cxxx', userId: 'Uccc' } },
        { type: 'follow', source: { type: 'user' } },
        { type: 'follow', source: { type: 'user', userId: '' } },
        { type: 'follow' },
        null,
      ],
    })).toEqual([])
  })

  it('LINE 後台按「Verify」送來的空通知、格式不對的內容，都是空的', () => {
    expect(friendChanges({ destination: 'U0', events: [] })).toEqual([])
    expect(friendChanges({})).toEqual([])
    expect(friendChanges(null)).toEqual([])
    expect(friendChanges({ events: 'follow' })).toEqual([])
  })
})

describe('lineChannelSecret', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('有設 LINE_MESSAGING_CHANNEL_SECRET 就用它', () => {
    vi.stubEnv('LINE_MESSAGING_CHANNEL_SECRET', 'from-env')
    expect(lineChannelSecret()).toBe('from-env')
  })

  it('沒設、設成空字串，正式環境回 null（不會用開發用的密鑰）', () => {
    vi.stubEnv('LINE_MESSAGING_CHANNEL_SECRET', '')
    expect(lineChannelSecret()).toBeNull()
  })
})
