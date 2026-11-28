// POST /api/dev/test-doubles：BDD 指定綠界查詢、銀行查詢的結果（server/utils/testDoubles.ts）。
//
// ⚠ 只在開發模式（pnpm dev）存在，正式環境回 404，跟 /api/auth/dev-login 一樣。
//
// body：
//   { ecpay_query: { trade_no, result: 'paid' | 'unpaid' | 'no_response' | null } }  null 是取消指定，照常問綠界
//   { bank_no_answer: { ref, on: true | false } }                                     ref 是退款編號
//   { reset: true }                                                                    全部清掉（每個情境開始前）
import type { FakeEcpayQuery } from '~~/server/utils/testDoubles'

const RESULTS: FakeEcpayQuery[] = ['paid', 'unpaid', 'no_response']

export default defineEventHandler(async (event) => {
  const doubles = testDoubles()
  if (!doubles) throw createError({ statusCode: 404, statusMessage: 'Not Found' })

  const body = ((await readBody(event)) ?? {}) as {
    reset?: boolean
    ecpay_query?: { trade_no?: unknown, result?: unknown }
    bank_no_answer?: { ref?: unknown, on?: unknown }
  }
  const bad = () => createError({ statusCode: 400, statusMessage: 'VALIDATION_FAILED' })

  if (body.reset) {
    doubles.ecpayQuery.clear()
    doubles.bankNoAnswer.clear()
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
  return { ok: true }
})
