import { describe, expect, it } from 'vitest'
import { lineIdHash } from '../../../../server/utils/lineIdHash'

const SECRET = 'x'.repeat(32)

describe('lineIdHash：停權、禁約中刪除帳號時留下的 LINE 編號雜湊值（A2 規則 5）', () => {
  it('同一個 LINE 編號、同一把密鑰，算出來一樣（回來時才找得到舊帳號）', () => {
    expect(lineIdHash('U1234567890abcdef', SECRET)).toBe(lineIdHash('U1234567890abcdef', SECRET))
  })

  it('不同的 LINE 編號算出來不一樣', () => {
    expect(lineIdHash('U1234567890abcdef', SECRET)).not.toBe(lineIdHash('U1234567890abcdeg', SECRET))
  })

  it('換了密鑰就對不上（資料外洩也不能拿 LINE 編號去比對）', () => {
    expect(lineIdHash('U1234567890abcdef', SECRET)).not.toBe(lineIdHash('U1234567890abcdef', 'y'.repeat(32)))
  })

  it('是 64 個十六進位字元，看不出原本的 LINE 編號', () => {
    const h = lineIdHash('U1234567890abcdef', SECRET)
    expect(h).toMatch(/^[0-9a-f]{64}$/)
    expect(h).not.toContain('U1234567890abcdef')
  })

  it('不是單純的 SHA-256（沒有密鑰的人算不出來）', async () => {
    const { createHash } = await import('node:crypto')
    expect(lineIdHash('U1234567890abcdef', SECRET)).not.toBe(createHash('sha256').update('U1234567890abcdef').digest('hex'))
  })
})
