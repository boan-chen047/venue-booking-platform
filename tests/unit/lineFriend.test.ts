// 「加入好友」按鈕的網址（shared/utils/lineFriend.ts，A1，12/21）
import { describe, expect, it } from 'vitest'
import { lineFriendUrl } from '../../shared/utils/lineFriend'

describe('lineFriendUrl', () => {
  it('官方帳號 ID 換成加好友的網址，@ 要編碼', () => {
    expect(lineFriendUrl('@123abcde')).toBe('https://line.me/R/ti/p/%40123abcde')
    expect(lineFriendUrl(' @venue.tw ')).toBe('https://line.me/R/ti/p/%40venue.tw')
  })

  it('沒設定、少了 @、有奇怪的字元 → null（按鈕不能按）', () => {
    expect(lineFriendUrl('')).toBeNull()
    expect(lineFriendUrl(undefined)).toBeNull()
    expect(lineFriendUrl(null)).toBeNull()
    expect(lineFriendUrl('123abcde')).toBeNull()
    expect(lineFriendUrl('@')).toBeNull()
    expect(lineFriendUrl('@abc/../x')).toBeNull()
    expect(lineFriendUrl('@abc?x=1')).toBeNull()
    expect(lineFriendUrl('https://evil.example/@abc')).toBeNull()
  })
})
