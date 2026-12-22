// 假扮綠界：測試不連到綠界的付款頁（要打卡號、OTP，又慢又不穩），改成
//   * 瀏覽器送往綠界的表單在半路攔下，記下欄位（金額、訂單編號），回一頁「綠界付款頁（測試替身）」
//   * 付款結果由測試自己組一則綠界格式的通知，用綠界公開的測試金鑰算檢查碼，送到我們的通知網址
// 檢查碼用的是正式程式的同一個函式（server/utils/ecpay.ts），它已經用綠界官方範例驗證過（tests/unit/server/utils/ecpay.test.ts）。
import { checkMacValue, formatTradeDate, type EcpayParams } from '../../../server/utils/ecpay'

export const ECPAY_ORIGIN = 'https://payment-stage.ecpay.com.tw'

function keys() {
  const hashKey = process.env.ECPAY_HASH_KEY
  const hashIv = process.env.ECPAY_HASH_IV
  if (!hashKey || !hashIv || !process.env.ECPAY_MERCHANT_ID) throw new Error('BDD 需要 .env 裡的綠界測試金鑰（見 .env.example）')
  return { hashKey, hashIv, merchantId: process.env.ECPAY_MERCHANT_ID }
}

export interface NotifyOptions {
  tradeNo: string
  amount: number
  paid?: boolean
  /** 故意把檢查碼弄錯（假的通知） */
  badChecksum?: boolean
}

/** 組一則綠界的付款結果通知（ReturnURL／OrderResultURL 的格式相同） */
export function notification({ tradeNo, amount, paid = true, badChecksum = false }: NotifyOptions): EcpayParams {
  const { hashKey, hashIv, merchantId } = keys()
  const now = formatTradeDate(new Date())
  const params: EcpayParams = {
    MerchantID: merchantId,
    MerchantTradeNo: tradeNo,
    StoreID: '',
    RtnCode: paid ? '1' : '10100058', // 10100058：綠界的「付款失敗」代碼之一
    RtnMsg: paid ? '交易成功' : '付款失敗',
    TradeNo: `2611${Date.now().toString().slice(-10)}`,
    TradeAmt: String(amount),
    PaymentDate: now,
    PaymentType: 'Credit_CreditCard',
    PaymentTypeChargeFee: '0',
    TradeDate: now,
    SimulatePaid: '0',
    CustomField1: '', CustomField2: '', CustomField3: '', CustomField4: '',
  }
  params.CheckMacValue = badChecksum ? '0'.repeat(64) : checkMacValue(params, hashKey, hashIv)
  return params
}
