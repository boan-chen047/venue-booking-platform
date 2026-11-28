// 測試替身：只在開發模式（pnpm dev）有作用，正式環境一律照實際結果。
//
// BDD 要測「排程向綠界查到已付款」「銀行一直沒有回覆」，但：
//   * 綠界的測試環境要真的刷卡才查得到已付款，正式網址上卡號只能由你填，自動測試做不到；
//   * 模擬銀行查詢時一定有結果（有這筆就是轉出或沒轉出），沒有「沒回覆」的情況。
// 所以測試透過 POST /api/dev/test-doubles 指定「這筆訂單查詢時回什麼」，排程和退款查詢用到時先看這裡。
// 沒指定的照常去問綠界、問模擬銀行。
//
// 存在記憶體（globalThis：開發模式改程式時模組會重新載入，掛在 globalThis 才不會被清掉）。
// 開發伺服器只有一個，測試一次只跑一個情境（playwright.config.ts 的 workers: 1），不會互相干擾。

/** 綠界查詢訂單時要回的結果：paid 已付款、unpaid 還沒付款、no_response 綠界沒回應 */
export type FakeEcpayQuery = 'paid' | 'unpaid' | 'no_response'

interface TestDoubles {
  /** 訂單編號 → 綠界查詢的結果 */
  ecpayQuery: Map<string, FakeEcpayQuery>
  /** 退款編號（轉帳序號）：向模擬銀行查詢時一直沒有回覆 */
  bankNoAnswer: Set<string>
}

const g = globalThis as typeof globalThis & { __venueTestDoubles?: TestDoubles }

export function testDoubles(): TestDoubles | null {
  if (!import.meta.dev) return null
  g.__venueTestDoubles ??= { ecpayQuery: new Map(), bankNoAnswer: new Set() }
  return g.__venueTestDoubles
}
