// 請求次數上限（02「防止濫用」：登入後每個帳號每分鐘 60 次、沒登入每個網路位址 300 次、送出預約 6 次，超過擋 1 分鐘後自動解除）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOOKING_LIMIT, GENERAL_LIMIT, GUEST_LIMIT, clientIp, clientKey, createLimiter, limitBooking } from '../../../../server/utils/rateLimit'

const T0 = 1_800_000_000_000

/** 同一時間連打 n 次，回傳每一次要等幾秒（0 表示放行） */
const burst = (hit: (key: string, now: number) => number, n: number, now = T0, key = 'a') => Array.from({ length: n }, () => hit(key, now))

describe('createLimiter', () => {
  it('上限照規格：登入後 60 次、訪客 300 次、送出預約 6 次', () => {
    expect([GENERAL_LIMIT, GUEST_LIMIT, BOOKING_LIMIT]).toEqual([60, 300, 6])
  })

  it('上限以內都放行，第 61 次開始擋', () => {
    const r = burst(createLimiter(60), 62)
    expect(r.slice(0, 60).every(w => w === 0)).toBe(true)
    expect(r.slice(60)).toEqual([60, 60])
  })

  it('從第 1 次算起滿 1 分鐘就重新計算', () => {
    const hit = createLimiter(3)
    burst(hit, 3)
    expect(hit('a', T0 + 60_000)).toBe(0)
  })

  it('被擋的時候一直打，不會越擋越久；時間到自動解除', () => {
    const hit = createLimiter(3)
    burst(hit, 4)
    expect(hit('a', T0 + 20_000)).toBe(40)
    expect(hit('a', T0 + 59_500)).toBe(1)
    expect(burst(hit, 4, T0 + 60_000)).toEqual([0, 0, 0, 60])
  })

  it('每個人分開算', () => {
    const hit = createLimiter(3)
    burst(hit, 4)
    expect(hit('b', T0)).toBe(0)
  })

  it('過期的紀錄會清掉；同時太多人時也不會無限變大', () => {
    const hit = createLimiter(3, 100)
    for (let i = 0; i < 100; i++) hit(`k${i}`, T0)
    hit('later', T0 + 60_000)
    expect(hit.size()).toBe(1)
    for (let i = 0; i < 500; i++) hit(`n${i}`, T0 + 60_001)
    expect(hit.size()).toBeLessThanOrEqual(100)
  })
})

describe('clientIp 訪客的網路位址', () => {
  it('在 Vercel 上看平台寫入的 x-forwarded-for，不需要環境變數', () => {
    expect(clientIp('1.2.3.4', undefined, 'vercel')).toBe('1.2.3.4')
    expect(clientIp('1.2.3.4, 5.6.7.8', '127.0.0.1', 'vercel')).toBe('1.2.3.4')
    expect(clientIp(undefined, undefined, 'vercel')).toBeUndefined()
  })

  it('在別的地方不相信標頭（誰都能自己填），用連線的位址', () => {
    expect(clientIp('9.9.9.9', '127.0.0.1', 'node-server')).toBe('127.0.0.1')
    expect(clientIp('9.9.9.9', '127.0.0.1', undefined)).toBe('127.0.0.1')
  })
})

describe('clientKey 用誰來計算', () => {
  it('有登入用帳號，不看網路位址', () => {
    expect(clientKey(12, '1.2.3.4')).toBe('user:12')
  })

  it('沒登入用網路位址', () => {
    expect(clientKey(null, '1.2.3.4')).toBe('ip:1.2.3.4')
    expect(clientKey(null, '::ffff:1.2.3.4')).toBe('ip:1.2.3.4')
  })

  // 一個家用網路就分得到整段 /64，換後半段位址就能繞過
  it('IPv6 用前半段（同一個網路）計算', () => {
    expect(clientKey(null, '2001:db8:1:2:aaaa::1')).toBe(clientKey(null, '2001:db8:1:2:bbbb:cccc:dddd:2'))
    expect(clientKey(null, '2001:db8:1:2::1')).not.toBe(clientKey(null, '2001:db8:1:3::1'))
    expect(clientKey(null, '2001:db8::1')).toBe(clientKey(null, '2001:db8:0:0:5::9'))
  })

  it('兩個都沒有（伺服器自己呼叫自己）：不計算', () => {
    expect(clientKey(null, undefined)).toBeNull()
  })
})

describe('limitBooking 送出預約', () => {
  const member = (id: number, role: 'customer' | 'admin' = 'customer') => ({ id, role }) as Parameters<typeof limitBooking>[1]
  const event = {} as Parameters<typeof limitBooking>[0]
  const tries = (n: number, m: ReturnType<typeof member>) => Array.from({ length: n }, () => {
    try { limitBooking(event, m) }
    catch (e) { return (e as { data: { scope: string } }).data.scope }
    return 'ok'
  })

  beforeEach(() => {
    vi.stubGlobal('setResponseHeader', () => {})
    vi.stubGlobal('createError', (o: object) => Object.assign(new Error('HTTP_ERROR'), o))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('同一個帳號第 7 次被擋，別人不受影響', () => {
    expect(tries(7, member(101))).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'booking'])
    expect(tries(1, member(102))).toEqual(['ok'])
  })

  it('管理者不限制', () => {
    expect(new Set(tries(30, member(103, 'admin')))).toEqual(new Set(['ok']))
  })
})
