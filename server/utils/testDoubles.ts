// 測試替身：只在開發模式（pnpm dev）有作用，正式環境一律照實際結果。
//
// BDD 要測「排程向綠界查到已付款」「銀行一直沒有回覆」，但：
//   * 綠界的測試環境要真的刷卡才查得到已付款，正式網址上卡號只能由需求方填，自動測試做不到；
//   * 模擬銀行查詢時一定有結果（有這筆就是轉出或沒轉出），沒有「沒回覆」的情況。
// 所以測試透過 POST /api/dev/test-doubles 指定「這筆訂單查詢時回什麼」，排程和退款查詢用到時先看這裡。
// 沒指定的照常去問綠界、問模擬銀行。
// Google Drive（E4 資料備份，12/10）：開發模式一律寫到這裡的假 Drive，不會真的上傳到正式的雲端硬碟；
// 測試也可以指定「寫檔時回錯誤」，或先放幾份舊的備份檔（測刪掉超過 5 年的）。
//
// LINE 推播（E2 前一天提醒，12/22）：開發模式一律不連到 LINE，推播記在這裡；測試可以指定推給誰會失敗、
// 現在算不算過了 21:00、LINE 說誰是好友。
//
// 存在記憶體（globalThis：開發模式改程式時模組會重新載入，掛在 globalThis 才不會被清掉）。
// 開發伺服器只有一個，測試一次只跑一個情境（playwright.config.ts 的 workers: 1），不會互相干擾。

import type { FakeDrive } from './drive'
import type { LinePush } from './lineMessaging'

/** 綠界查詢訂單時要回的結果：paid 已付款、unpaid 還沒付款、no_response 綠界沒回應 */
export type FakeEcpayQuery = 'paid' | 'unpaid' | 'no_response'

export interface FakeLine {
  /** LINE 受理的推播，依順序 */
  pushes: LinePush[]
  /** 推給這些人（LINE userId）會回錯誤 */
  failFor: Set<string>
  /** 跟 LINE 查好友狀態時回什麼；沒指定的是「查不到」 */
  friends: Map<string, boolean>
  /** 現在算不算過了 21:00（付款成功要不要立刻推）。測試不能等到晚上，所以不看真的時間 */
  afterReminderTime: boolean
}

interface TestDoubles {
  /** 訂單編號 → 綠界查詢的結果 */
  ecpayQuery: Map<string, FakeEcpayQuery>
  /** 退款編號（轉帳序號）：向模擬銀行查詢時一直沒有回覆 */
  bankNoAnswer: Set<string>
  /** 假 Google Drive（server/utils/drive.ts） */
  drive: FakeDrive
  /** 假 LINE（server/utils/lineMessaging.ts） */
  line: FakeLine
}

export const emptyDrive = (): FakeDrive => ({ files: new Map(), failDaily: null, failAll: null })
export const emptyLine = (): FakeLine => ({ pushes: [], failFor: new Set(), friends: new Map(), afterReminderTime: false })

/** 假的推播，回 HTTP 狀態碼：指定會失敗的回 500；同一把 key 送過了回 409，跟 LINE 一樣 */
export function fakePush(line: FakeLine, push: LinePush): number {
  if (line.failFor.has(push.to)) return 500
  if (line.pushes.some(p => p.retryKey === push.retryKey)) return 409
  line.pushes.push(push)
  return 200
}

const g = globalThis as typeof globalThis & { __venueTestDoubles?: TestDoubles }

export function testDoubles(): TestDoubles | null {
  if (!import.meta.dev) return null
  g.__venueTestDoubles ??= { ecpayQuery: new Map(), bankNoAnswer: new Set(), drive: emptyDrive(), line: emptyLine() }
  // 開發伺服器沒重開、只是改了程式的話，舊的物件沒有後來加的欄位，補上
  g.__venueTestDoubles.drive ??= emptyDrive()
  g.__venueTestDoubles.line ??= emptyLine()
  return g.__venueTestDoubles
}
