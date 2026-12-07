// 綠界全方位金流（AIO）的工具：檢查碼、付款表單欄位、查詢訂單（04 循序圖 2、3）。
// 官方文件：https://developers.ecpay.com.tw/2856/（測試介接資訊）、/2902/（檢查碼）、/2862/（產生訂單）
//
// 這個檔只做「跟綠界講話要用的格式」，不碰資料庫，所以可以單獨寫單元測試。
import { createHash, timingSafeEqual } from 'node:crypto'

/** 綠界的欄位都是字串（表單送出時數字也會變字串） */
export type EcpayParams = Record<string, string>

export interface EcpayConfig {
  merchantId: string
  hashKey: string
  hashIv: string
  /** 綠界的網址：測試環境 payment-stage、正式環境 payment */
  baseUrl: string
}

/** 讀環境變數。正式上線時只要換這四個值，程式不用改（02：正式上線時只需更換綠界帳號） */
export function ecpayConfig(): EcpayConfig {
  const merchantId = process.env.ECPAY_MERCHANT_ID
  const hashKey = process.env.ECPAY_HASH_KEY
  const hashIv = process.env.ECPAY_HASH_IV
  if (!merchantId || !hashKey || !hashIv) {
    throw createError({ statusCode: 500, statusMessage: 'SERVER_MISCONFIGURED', message: '缺少環境變數 ECPAY_MERCHANT_ID、ECPAY_HASH_KEY 或 ECPAY_HASH_IV，請照 .env.example 設定' })
  }
  // 沒特別設定就用測試環境，避免還沒準備好就打到正式環境收真的錢
  const production = process.env.ECPAY_ENV === 'production'
  return { merchantId, hashKey, hashIv, baseUrl: production ? 'https://payment.ecpay.com.tw' : 'https://payment-stage.ecpay.com.tw' }
}

/**
 * 綠界規定的網址編碼，跟 .NET 的 HttpUtility.UrlEncode 一樣。
 * JavaScript 的 encodeURIComponent 有三個地方不同：空白要變 +、~ 和 ' 要編碼。
 */
function dotNetUrlEncode(text: string): string {
  return encodeURIComponent(text).replace(/%20/g, '+').replace(/~/g, '%7E').replace(/'/g, '%27')
}

/**
 * 算檢查碼（CheckMacValue，SHA256）。步驟照官方文件：
 * 1 參數依名稱 A→Z 排序，用 & 串起來（不含 CheckMacValue 自己）
 * 2 前面加 HashKey=…&、後面加 &HashIV=…
 * 3 整串做網址編碼 → 4 轉小寫 → 5 SHA256 → 6 轉大寫
 */
export function checkMacValue(params: EcpayParams, hashKey: string, hashIv: string): string {
  const sorted = Object.keys(params)
    .filter(k => k !== 'CheckMacValue')
    // 官方說「英文字母 A 到 Z」不分大小寫；用 localeCompare 會受語系影響，所以自己轉小寫比
    .sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0))
    .map(k => `${k}=${params[k]}`)
    .join('&')
  const raw = `HashKey=${hashKey}&${sorted}&HashIV=${hashIv}`
  return createHash('sha256').update(dotNetUrlEncode(raw).toLowerCase()).digest('hex').toUpperCase()
}

/** 檢查綠界送來的資料是不是真的：用同樣的方法算一次，跟它帶來的檢查碼比對 */
export function verifyCheckMac(params: EcpayParams, hashKey: string, hashIv: string): boolean {
  const given = params.CheckMacValue
  if (!given) return false
  const a = Buffer.from(checkMacValue(params, hashKey, hashIv))
  const b = Buffer.from(given.toUpperCase())
  // timingSafeEqual：比對時間跟內容無關，沒辦法用回應快慢猜出正確的檢查碼
  return a.length === b.length && timingSafeEqual(a, b)
}

/** 綠界要的交易時間格式：yyyy/MM/dd HH:mm:ss，台北時間 */
export function formatTradeDate(now: Date): string {
  const t = new Date(now.getTime() + 8 * 3600e3).toISOString() // 加 8 小時後用 UTC 讀，就是台北時間
  return `${t.slice(0, 4)}/${t.slice(5, 7)}/${t.slice(8, 10)} ${t.slice(11, 19)}`
}

/**
 * 產生送給綠界的訂單編號。綠界規定：英數字、最多 20 碼、不能重複使用。
 * 顧客每按一次「前往付款」都要一個新的編號，所以用「預約編號＋時間＋亂數」組成：
 *   VB 12 T MGX1K2AB 7Q → VB12TMGX1K2AB7Q
 * 編號裡看得出是哪一筆預約，對帳時好找。
 */
export function newTradeNo(bookingId: number, now: Date = new Date()): string {
  const time = now.getTime().toString(36).toUpperCase() // 8～9 碼
  const random = Math.floor(Math.random() * 36 * 36).toString(36).toUpperCase().padStart(2, '0')
  return `VB${bookingId}T${time}${random}`.slice(0, 20)
}

export interface CheckoutInput {
  tradeNo: string
  amount: number
  /** 顯示在綠界付款頁的品名，例如「羽球 A 場 11/20 15:00–17:00」 */
  itemName: string
  /** 伺服器通知的網址（ReturnURL）：付款成功只認這裡收到的通知 */
  returnUrl: string
  /** 付款後把瀏覽器導回來的網址（OrderResultURL）：不能跟 ReturnURL 一樣 */
  orderResultUrl: string
  /** 顧客在綠界按「返回商店」回到的網址 */
  clientBackUrl: string
  now?: Date
}

/** 要送去綠界的表單：網址和所有欄位（含檢查碼）。綠界規定要由瀏覽器送出表單，不能由伺服器直接呼叫 */
export function buildCheckout(config: EcpayConfig, input: CheckoutInput): { action: string, fields: EcpayParams } {
  const fields: EcpayParams = {
    MerchantID: config.merchantId,
    MerchantTradeNo: input.tradeNo,
    MerchantTradeDate: formatTradeDate(input.now ?? new Date()),
    PaymentType: 'aio',
    TotalAmount: String(input.amount),
    TradeDesc: 'venue booking', // 綠界規定不能有特殊字元，用英文最保險；顧客看到的是 ItemName
    ItemName: input.itemName,
    ReturnURL: input.returnUrl,
    OrderResultURL: input.orderResultUrl,
    ClientBackURL: input.clientBackUrl,
    ChoosePayment: 'Credit', // 只開信用卡：即時知道結果。ATM、超商要等顧客去繳，跟 15 分鐘的付款期限不合
    EncryptType: '1', // 1＝SHA256
  }
  fields.CheckMacValue = checkMacValue(fields, config.hashKey, config.hashIv)
  return { action: `${config.baseUrl}/Cashier/AioCheckOut/V5`, fields }
}

/** 綠界付款結果裡我們會用到的欄位（伺服器通知、瀏覽器導回、查詢訂單的內容大致相同） */
export interface EcpayResult {
  tradeNo: string // 我們的訂單編號 MerchantTradeNo
  paid: boolean
  amount: number
  ecpayTradeNo: string | null
  paymentType: string | null
  /** 綠界後台按「模擬付款」送來的通知：只是測試通知收不收得到，不是真的有人付款，不能入帳 */
  simulated: boolean
  /**
   * 綠界記錄的實際付款時間（PaymentDate），ISO 格式；沒有或格式不對是 null。
   * 晚到的付款變成待退款時，用它判斷顧客是不是在期限內就付清了（migration 015，11/30 決定）
   */
  paidAt: string | null
  /**
   * 綠界說「付款結果待確認」（通知的 RtnCode 10300066，12/07 ACID 檢查 F2）：還不知道有沒有扣款，
   * 不能當成失敗（以前會把付款改成失敗、從排程消失），付款維持待付款、繼續查
   */
  awaiting: boolean
}

/** 綠界通知的 RtnCode：付款結果待確認（F2） */
export const RTN_AWAITING = '10300066'

/**
 * 綠界的時間 yyyy/MM/dd HH:mm:ss（台北時間）轉成 ISO；格式不對、或日期不存在（2/30、25:00）回 null。
 * 不存在的日期 JavaScript 會自動往後推（2/30 變 3/2），資料庫卻會拒絕，整筆入帳就失敗，
 * 所以轉回綠界的格式比對，一樣才算數
 */
export function parseTradeDate(value: string | undefined): string | null {
  const m = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(value ?? '')
  if (!m) return null
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}+08:00`
  const t = Date.parse(iso)
  return !Number.isNaN(t) && formatTradeDate(new Date(t)) === value ? iso : null
}

/** 伺服器通知（ReturnURL）和瀏覽器導回（OrderResultURL）的內容：RtnCode 是 1 才是付款成功 */
export function parseNotification(params: EcpayParams): EcpayResult {
  return {
    tradeNo: params.MerchantTradeNo ?? '',
    paid: params.RtnCode === '1',
    awaiting: params.RtnCode === RTN_AWAITING,
    amount: Number(params.TradeAmt),
    ecpayTradeNo: params.TradeNo || null,
    paymentType: params.PaymentType || null,
    simulated: params.SimulatePaid === '1',
    paidAt: parseTradeDate(params.PaymentDate),
  }
}

/** 查詢訂單的結果：paid 已付款、unpaid 還沒付款、unknown 不認得的狀態代碼（F2：不當成失敗） */
export type TradeQueryStatus = 'paid' | 'unpaid' | 'unknown'

/** 查詢最多等多久：綠界回應掛住時，不能卡住整輪排程、也不能超過排程領取的 2 分鐘（12/07 ACID 檢查 F16） */
const QUERY_TIMEOUT_MS = 15_000

/**
 * 查詢訂單的 TradeStatus 換成我們的三種結果（12/07 ACID 檢查 F2，兩人第 2 輪）：
 *   1         已付款
 *   0         還沒付款
 *   10200095  訂單還沒成立（顧客還沒在綠界完成付款）：也是還沒付。顧客可能還在綠界頁面上，不是確定失敗
 *   其他       不認得：不確定有沒有扣款，當成「這次沒問到」，連續 3 次才算一次查詢（資料庫 note_unknown_query）
 * 以前除了 1、0 一律當失敗，會把還不確定的付款排除在之後的查詢外
 */
export function tradeQueryStatus(tradeStatus: string | undefined): TradeQueryStatus {
  if (tradeStatus === '1') return 'paid'
  if (tradeStatus === '0' || tradeStatus === '10200095') return 'unpaid'
  return 'unknown'
}

/**
 * 主動向綠界查一筆訂單的付款狀態（循序圖 3）。
 * 回應要是同一個特店、同一筆訂單才採用（F2，Codex 第 2 輪）；查不到、逾時或回應不可信回 null。
 */
export async function queryTrade(config: EcpayConfig, tradeNo: string): Promise<{ status: TradeQueryStatus, result: EcpayResult } | null> {
  const fields: EcpayParams = {
    MerchantID: config.merchantId,
    MerchantTradeNo: tradeNo,
    TimeStamp: String(Math.floor(Date.now() / 1000)), // 綠界只接受 3 分鐘內的時間
  }
  fields.CheckMacValue = checkMacValue(fields, config.hashKey, config.hashIv)

  let text: string
  try {
    text = await $fetch<string>(`${config.baseUrl}/Cashier/QueryTradeInfo/V5`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
      responseType: 'text',
      timeout: QUERY_TIMEOUT_MS,
    })
  }
  catch (e) {
    console.error('[ecpay] 查詢訂單失敗：', (e as Error).message)
    return null
  }

  // 回應是 a=1&b=2 的格式
  const params: EcpayParams = Object.fromEntries(new URLSearchParams(text))
  if (!verifyCheckMac(params, config.hashKey, config.hashIv)) {
    console.error('[ecpay] 查詢訂單的回應檢查碼不對，不採用')
    return null
  }
  if (params.MerchantID !== config.merchantId || params.MerchantTradeNo !== tradeNo) {
    console.error(`[ecpay] 查詢訂單的回應不是這一筆（${params.MerchantID}/${params.MerchantTradeNo}），不採用`)
    return null
  }
  const status = tradeQueryStatus(params.TradeStatus)
  if (status === 'unknown') console.error(`[ecpay] 查詢訂單 ${tradeNo} 回了不認得的狀態 ${params.TradeStatus}`)
  return {
    status,
    result: {
      tradeNo,
      paid: status === 'paid',
      awaiting: false,
      amount: Number(params.TradeAmt),
      ecpayTradeNo: params.TradeNo || null,
      paymentType: params.PaymentType || null,
      simulated: false,
      paidAt: parseTradeDate(params.PaymentDate),
    },
  }
}
