import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildCheckout,
  checkMacValue,
  ecpayConfig,
  formatTradeDate,
  newTradeNo,
  parseNotification,
  parseTradeDate,
  queryTrade,
  tradeQueryStatus,
  verifyCheckMac,
  type EcpayConfig,
  type EcpayParams,
} from '../../../../server/utils/ecpay'
import { fakeCreateError } from '../../support/fakeDb'

// 綠界公開的測試特店金鑰（https://developers.ecpay.com.tw/2856/）
const KEY = 'pwFHCqoQZGmho4w6'
const IV = 'EkRm7iFT261dpevs'

describe('checkMacValue：綠界檢查碼', () => {
  // 官方文件「檢查碼機制」頁的範例（https://developers.ecpay.com.tw/2902/），算出來要跟官方的答案一模一樣
  const OFFICIAL = {
    TradeDesc: '促銷方案',
    PaymentType: 'aio',
    MerchantTradeDate: '2023/03/12 15:30:23',
    MerchantTradeNo: 'ecpay20230312153023',
    MerchantID: '3002607',
    ReturnURL: 'https://www.ecpay.com.tw/receive.php',
    ItemName: 'Apple iphone 15',
    TotalAmount: '30000',
    ChoosePayment: 'ALL',
    EncryptType: '1',
  }
  const ANSWER = '6C51C9E6888DE861FD62FB1DD17029FC742634498FD813DC43D4243B5685B840'

  it('官方範例算出官方的檢查碼', () => {
    expect(checkMacValue(OFFICIAL, KEY, IV)).toBe(ANSWER)
  })

  it('欄位順序不影響結果（會自己排序）', () => {
    const reversed = Object.fromEntries(Object.entries(OFFICIAL).reverse())
    expect(checkMacValue(reversed, KEY, IV)).toBe(ANSWER)
  })

  it('已經帶著 CheckMacValue 的資料，算的時候不把它算進去', () => {
    expect(checkMacValue({ ...OFFICIAL, CheckMacValue: 'whatever' }, KEY, IV)).toBe(ANSWER)
  })

  it('金額被改掉，檢查碼就不一樣', () => {
    expect(checkMacValue({ ...OFFICIAL, TotalAmount: '3' }, KEY, IV)).not.toBe(ANSWER)
  })
})

describe('verifyCheckMac：確認資料真的是綠界送的', () => {
  const data = { MerchantID: '3002607', MerchantTradeNo: 'VB12TABC', RtnCode: '1', TradeAmt: '600' }
  const signed = { ...data, CheckMacValue: checkMacValue(data, KEY, IV) }

  it('檢查碼正確 → 通過', () => {
    expect(verifyCheckMac(signed, KEY, IV)).toBe(true)
  })
  it('檢查碼是小寫也通過', () => {
    expect(verifyCheckMac({ ...signed, CheckMacValue: signed.CheckMacValue.toLowerCase() }, KEY, IV)).toBe(true)
  })
  it('金額被改成 60 → 不通過', () => {
    expect(verifyCheckMac({ ...signed, TradeAmt: '60' }, KEY, IV)).toBe(false)
  })
  it('沒帶檢查碼 → 不通過', () => {
    expect(verifyCheckMac(data, KEY, IV)).toBe(false)
  })
  it('用別的金鑰算的 → 不通過', () => {
    expect(verifyCheckMac({ ...data, CheckMacValue: checkMacValue(data, 'wrongkeywrongkey', IV) }, KEY, IV)).toBe(false)
  })
})

describe('formatTradeDate：交易時間用台北時間', () => {
  it('UTC 07:30 是台北 15:30', () => {
    expect(formatTradeDate(new Date('2026-11-20T07:30:23Z'))).toBe('2026/11/20 15:30:23')
  })
  it('UTC 晚上 6 點已經是台北的隔天', () => {
    expect(formatTradeDate(new Date('2026-11-20T18:05:09Z'))).toBe('2026/11/21 02:05:09')
  })
})

describe('parseTradeDate：解析綠界的付款時間', () => {
  it.each([
    ['2026/11/30 00:00:00', '2026-11-30T00:00:00+08:00'],
    ['2028/02/29 23:59:59', '2028-02-29T23:59:59+08:00'],
  ])('將 %s 轉為保留台北時差的 ISO 格式', (value, expected) => {
    expect(parseTradeDate(value)).toBe(expected)
  })

  it('沒有帶付款時間或欄位是空字串時回傳 null', () => {
    expect(parseTradeDate(undefined)).toBeNull()
    expect(parseTradeDate('')).toBeNull()
  })

  it.each(['2026-11-30T15:30:00+08:00', '2026/11/30', '2026/1/30 15:30:00'])('拒絕不符合綠界格式的輸入 %s', (value) => {
    expect(parseTradeDate(value)).toBeNull()
  })

  it.each([
    '2026/02/29 15:30:00',
    '2026/02/30 15:30:00',
    '2026/13/01 15:30:00',
    '2026/11/30 25:00:00',
  ])('拒絕不存在的日期或時間 %s', (value) => {
    expect(parseTradeDate(value)).toBeNull()
  })
})

describe('newTradeNo：訂單編號', () => {
  it('英數字、最多 20 碼、看得出是哪一筆預約', () => {
    const no = newTradeNo(12)
    expect(no).toMatch(/^VB12T[A-Z0-9]+$/)
    expect(no.length).toBeLessThanOrEqual(20)
  })
  it('同一筆預約每次都不一樣（綠界不能重複使用編號）', () => {
    const now = new Date()
    const all = new Set(Array.from({ length: 50 }, () => newTradeNo(12, now)))
    expect(all.size).toBeGreaterThan(40) // 同一毫秒內靠 2 碼亂數區分
  })
  it('預約編號很大也不會超過 20 碼', () => {
    expect(newTradeNo(9_999_999).length).toBeLessThanOrEqual(20)
  })
})

describe('buildCheckout：送去綠界的表單', () => {
  const config = { merchantId: '3002607', hashKey: KEY, hashIv: IV, baseUrl: 'https://payment-stage.ecpay.com.tw' }
  const { action, fields } = buildCheckout(config, {
    tradeNo: 'VB12TABC', amount: 600, itemName: '羽球 A 場 11/20 15:00–17:00',
    returnUrl: 'https://example.test/api/webhooks/ecpay',
    orderResultUrl: 'https://example.test/api/webhooks/ecpay/return',
    clientBackUrl: 'https://example.test/my/bookings/12',
    now: new Date('2026-11-12T07:00:00Z'),
  })

  it('送到測試環境的 AioCheckOut', () => {
    expect(action).toBe('https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5')
  })
  it('金額、訂單編號、時間、付款方式', () => {
    expect(fields).toMatchObject({ MerchantID: '3002607', MerchantTradeNo: 'VB12TABC', TotalAmount: '600', MerchantTradeDate: '2026/11/12 15:00:00', PaymentType: 'aio', ChoosePayment: 'Credit', EncryptType: '1' })
  })
  it('兩個回呼網址不一樣（綠界規定）', () => {
    expect(fields.ReturnURL).not.toBe(fields.OrderResultURL)
  })
  it('附上的檢查碼驗得過', () => {
    expect(verifyCheckMac(fields, KEY, IV)).toBe(true)
  })
})

describe('parseNotification：讀綠界的付款結果', () => {
  it('RtnCode 是 1 才是付款成功', () => {
    expect(parseNotification({ MerchantTradeNo: 'VB12TABC', RtnCode: '1', TradeAmt: '600', TradeNo: '2611201530001', PaymentType: 'Credit_CreditCard', SimulatePaid: '0', PaymentDate: '2026/11/20 15:30:01' }))
      .toEqual({ tradeNo: 'VB12TABC', paid: true, awaiting: false, amount: 600, ecpayTradeNo: '2611201530001', paymentType: 'Credit_CreditCard', simulated: false, paidAt: '2026-11-20T15:30:01+08:00' })
  })
  it('其他代碼是付款失敗', () => {
    const r = parseNotification({ MerchantTradeNo: 'VB12TABC', RtnCode: '10100058', TradeAmt: '600' })
    expect(r.paid).toBe(false)
    expect(r.awaiting).toBe(false)
  })
  it('10300066 是付款結果待確認：不是成功、也不能當成失敗（12/07 ACID 檢查 F2）', () => {
    const r = parseNotification({ MerchantTradeNo: 'VB12TABC', RtnCode: '10300066', TradeAmt: '600' })
    expect(r.paid).toBe(false)
    expect(r.awaiting).toBe(true)
  })
  it('後台按「模擬付款」的通知會標記出來，不能入帳', () => {
    expect(parseNotification({ MerchantTradeNo: 'VB12TABC', RtnCode: '1', TradeAmt: '600', SimulatePaid: '1' }).simulated).toBe(true)
  })
})

describe('tradeQueryStatus：查詢訂單的 TradeStatus（12/07 ACID 檢查 F2）', () => {
  it.each([
    ['1', 'paid'],
    ['0', 'unpaid'],
    ['10200095', 'unpaid'], // 訂單還沒成立：顧客可能還在綠界頁面，不是確定失敗
    ['10200047', 'unknown'],
    [undefined, 'unknown'],
  ] as const)('%s → %s', (code, expected) => {
    expect(tradeQueryStatus(code)).toBe(expected)
  })
})

// 主動向綠界查詢訂單（server/utils/ecpay.ts queryTrade）與綠界設定（ecpayConfig）。
// 回應的檢查碼不對、不是同一個特店或同一筆訂單、查不到或逾時，都不能採用。

const CONFIG: EcpayConfig = { merchantId: '3002607', hashKey: KEY, hashIv: IV, baseUrl: 'https://payment-stage.ecpay.com.tw' }
const TRADE_NO = 'T20261221000012'
const NOW = Date.parse('2026-12-21T02:00:00.000Z')

interface FetchOptions { method: string, headers: Record<string, string>, body: string, responseType: string, timeout: number }
const ecpayFetch = vi.fn<(url: string, opts: FetchOptions) => Promise<string>>()

/** 綠界的回應：a=1&b=2，附上用同一組金鑰算的檢查碼 */
function response(overrides: EcpayParams = {}, key = CONFIG.hashKey): string {
  const params: EcpayParams = {
    MerchantID: CONFIG.merchantId,
    MerchantTradeNo: TRADE_NO,
    TradeStatus: '1',
    TradeAmt: '300',
    TradeNo: '2412211000001',
    PaymentType: 'Credit_CreditCard',
    PaymentDate: '2026/12/21 10:00:00',
    ...overrides,
  }
  params.CheckMacValue = checkMacValue(params, key, CONFIG.hashIv)
  return new URLSearchParams(params).toString()
}

describe('queryTrade 向綠界查詢訂單', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    ecpayFetch.mockReset()
    vi.stubGlobal('$fetch', ecpayFetch)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('送出的請求：特店、訂單編號、現在的時間戳記，附上驗得過的檢查碼；15 秒逾時', async () => {
    ecpayFetch.mockResolvedValue(response())
    await queryTrade(CONFIG, TRADE_NO)
    const [url, opts] = ecpayFetch.mock.calls[0]!
    expect(url).toBe('https://payment-stage.ecpay.com.tw/Cashier/QueryTradeInfo/V5')
    expect(opts).toMatchObject({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, responseType: 'text', timeout: 15_000 })
    const sent = Object.fromEntries(new URLSearchParams(opts.body))
    expect(sent).toMatchObject({ MerchantID: '3002607', MerchantTradeNo: TRADE_NO, TimeStamp: String(NOW / 1000) })
    expect(verifyCheckMac(sent, CONFIG.hashKey, CONFIG.hashIv)).toBe(true)
  })

  it('已付款：整理成入帳用的結果', async () => {
    ecpayFetch.mockResolvedValue(response())
    expect(await queryTrade(CONFIG, TRADE_NO)).toEqual({
      status: 'paid',
      result: {
        tradeNo: TRADE_NO, paid: true, awaiting: false, amount: 300, ecpayTradeNo: '2412211000001',
        paymentType: 'Credit_CreditCard', simulated: false, paidAt: '2026-12-21T10:00:00+08:00',
      },
    })
  })

  it.each([
    ['0', 'unpaid'],
    ['10200095', 'unpaid'],
  ])('TradeStatus %s：還沒付款', async (tradeStatus, status) => {
    ecpayFetch.mockResolvedValue(response({ TradeStatus: tradeStatus, TradeNo: '', PaymentType: '', PaymentDate: '' }))
    expect(await queryTrade(CONFIG, TRADE_NO)).toEqual({
      status,
      result: { tradeNo: TRADE_NO, paid: false, awaiting: false, amount: 300, ecpayTradeNo: null, paymentType: null, simulated: false, paidAt: null },
    })
  })

  it('不認得的 TradeStatus：unknown，不當成失敗，記在伺服器', async () => {
    ecpayFetch.mockResolvedValue(response({ TradeStatus: '10200047' }))
    const r = await queryTrade(CONFIG, TRADE_NO)
    expect(r).toMatchObject({ status: 'unknown', result: { paid: false } })
    expect(console.error).toHaveBeenCalledWith(`[ecpay] 查詢訂單 ${TRADE_NO} 回了不認得的狀態 10200047`)
  })

  it.each([
    ['回應的檢查碼是別的金鑰算的', () => response({}, 'otherHashKey0000')],
    ['回應被改過金額（檢查碼對不上）', () => response().replace('TradeAmt=300', 'TradeAmt=3')],
    ['回應沒有檢查碼', () => new URLSearchParams({ MerchantID: CONFIG.merchantId, MerchantTradeNo: TRADE_NO, TradeStatus: '1' }).toString()],
    ['回應是別的特店的', () => response({ MerchantID: '2000132' })],
    ['回應是別筆訂單的', () => response({ MerchantTradeNo: 'T20261221000099' })],
    ['回應是空的', () => ''],
  ])('%s：不採用，回 null', async (_label, make) => {
    ecpayFetch.mockResolvedValue(make())
    expect(await queryTrade(CONFIG, TRADE_NO)).toBeNull()
    expect(console.error).toHaveBeenCalled()
  })

  it('查詢失敗或逾時：回 null，記下錯誤訊息', async () => {
    ecpayFetch.mockRejectedValue(new Error('timeout'))
    expect(await queryTrade(CONFIG, TRADE_NO)).toBeNull()
    expect(console.error).toHaveBeenCalledWith('[ecpay] 查詢訂單失敗：', 'timeout')
  })
})

describe('ecpayConfig 綠界設定', () => {
  beforeEach(() => {
    vi.stubGlobal('createError', fakeCreateError)
    vi.stubEnv('ECPAY_MERCHANT_ID', '3002607')
    vi.stubEnv('ECPAY_HASH_KEY', 'key')
    vi.stubEnv('ECPAY_HASH_IV', 'iv')
    vi.stubEnv('ECPAY_ENV', undefined)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('沒特別設定：用測試環境，避免還沒準備好就收真的錢', () => {
    expect(ecpayConfig()).toEqual({ merchantId: '3002607', hashKey: 'key', hashIv: 'iv', baseUrl: 'https://payment-stage.ecpay.com.tw' })
  })

  it('ECPAY_ENV=production：正式環境', () => {
    vi.stubEnv('ECPAY_ENV', 'production')
    expect(ecpayConfig().baseUrl).toBe('https://payment.ecpay.com.tw')
  })

  it.each(['Production', 'prod', 'true'])('ECPAY_ENV=%s：不是剛好 production 就還是測試環境', (value) => {
    vi.stubEnv('ECPAY_ENV', value)
    expect(ecpayConfig().baseUrl).toBe('https://payment-stage.ecpay.com.tw')
  })

  it.each(['ECPAY_MERCHANT_ID', 'ECPAY_HASH_KEY', 'ECPAY_HASH_IV'])('缺 %s：500 SERVER_MISCONFIGURED', (name) => {
    vi.stubEnv(name, '')
    expect(() => ecpayConfig()).toThrow(expect.objectContaining({ statusCode: 500, statusMessage: 'SERVER_MISCONFIGURED' }))
  })
})
