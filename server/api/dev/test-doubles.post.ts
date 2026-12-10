// POST /api/dev/test-doubles：BDD 指定綠界查詢、銀行查詢的結果（server/utils/testDoubles.ts）。
//
// ⚠ 只在開發模式（pnpm dev）存在，正式環境回 404，跟 /api/auth/dev-login 一樣。
//
// body：
//   { ecpay_query: { trade_no, result: 'paid' | 'unpaid' | 'no_response' | null } }  null 是取消指定，照常問綠界
//   { bank_no_answer: { ref, on: true | false } }                                     ref 是退款編號
//   { drive: { fail_daily?, fail_all?, put? } }  假 Google Drive（E4）：fail_daily 寫每日備份時回的錯誤、fail_all 寫任何檔案都回的錯誤
//                                                （null 是恢復正常）；put 先放一份備份檔 { kind, period }（測刪舊檔）
//   { reset: true }                                                                    全部清掉（每個情境開始前）
// 回傳假 Drive 上目前的檔案（測試用來看備份檔的內容），只送 {} 就是單純查看。
import type { FakeEcpayQuery } from '~~/server/utils/testDoubles'
import type { BackupKind } from '~~/server/utils/drive'

const RESULTS: FakeEcpayQuery[] = ['paid', 'unpaid', 'no_response']

export default defineEventHandler(async (event) => {
  const doubles = testDoubles()
  if (!doubles) throw createError({ statusCode: 404, statusMessage: 'Not Found' })

  const body = ((await readBody(event)) ?? {}) as {
    reset?: boolean
    ecpay_query?: { trade_no?: unknown, result?: unknown }
    bank_no_answer?: { ref?: unknown, on?: unknown }
    drive?: { fail_daily?: unknown, fail_all?: unknown, put?: { kind?: unknown, period?: unknown } }
  }
  const bad = () => createError({ statusCode: 400, statusMessage: 'VALIDATION_FAILED' })

  if (body.reset) {
    doubles.ecpayQuery.clear()
    doubles.bankNoAnswer.clear()
    doubles.drive = emptyDrive()
  }
  if (body.ecpay_query) {
    const { trade_no: tradeNo, result } = body.ecpay_query
    if (typeof tradeNo !== 'string' || !tradeNo) throw bad()
    if (result === null) doubles.ecpayQuery.delete(tradeNo)
    else if (RESULTS.includes(result as FakeEcpayQuery)) doubles.ecpayQuery.set(tradeNo, result as FakeEcpayQuery)
    else throw bad()
  }
  if (body.bank_no_answer) {
    const { ref, on } = body.bank_no_answer
    if (typeof ref !== 'string' || !ref) throw bad()
    if (on) doubles.bankNoAnswer.add(ref)
    else doubles.bankNoAnswer.delete(ref)
  }
  if (body.drive) {
    const { fail_daily: failDaily, fail_all: failAll, put } = body.drive
    const text = (v: unknown) => (typeof v === 'string' && v ? v : null)
    if (failDaily !== undefined) doubles.drive.failDaily = text(failDaily)
    if (failAll !== undefined) doubles.drive.failAll = text(failAll)
    if (put) {
      const kind = put.kind as BackupKind
      if ((kind !== 'daily' && kind !== 'monthly') || typeof put.period !== 'string') throw bad()
      const key = `${kind}:${put.period}`
      doubles.drive.files.set(key, { kind, period: put.period, name: `${put.period}.csv`, csv: '', id: `fake-${key}`, folder: `${put.period.slice(0, 4)}/${put.period.slice(5, 7)}` })
    }
  }
  return { ok: true, drive: [...doubles.drive.files.values()] }
})
