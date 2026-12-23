import { describe, expect, it } from 'vitest'
import { pageFailure } from '../../../../app/utils/pageFailure'

// 整頁讀不到時顯示哪一種錯誤頁（app/utils/pageFailure.ts）

describe('pageFailure', () => {
  it('沒有錯誤但缺少需要的內容（例如還沒有收據）：找不到', () => {
    expect(pageFailure(undefined, '找不到這張收據')).toEqual({ statusCode: 404, message: '找不到這張收據', fatal: true })
    expect(pageFailure(null, '找不到這張收據').statusCode).toBe(404)
  })

  it.each([400, 403, 404])('後端回 %i：找不到', (statusCode) => {
    expect(pageFailure({ statusCode }, '找不到這筆預約')).toMatchObject({ statusCode: 404, message: '找不到這筆預約' })
  })

  it('登入過期：請重新登入，不說找不到', () => {
    expect(pageFailure({ statusCode: 401 }, '找不到這筆預約')).toMatchObject({ statusCode: 401, message: '登入已經過期' })
  })

  it('操作太頻繁：請等一下，不說找不到', () => {
    expect(pageFailure({ statusCode: 429 }, '找不到這筆預約')).toMatchObject({ statusCode: 429, message: '操作太頻繁，請等一分鐘再試' })
  })

  it.each([500, 502, 503, undefined])('伺服器或網路出錯（%s）：暫時讀不到，不說找不到', (statusCode) => {
    expect(pageFailure({ statusCode }, '找不到這筆預約')).toMatchObject({ statusCode: 503, message: '暫時讀不到資料' })
  })
})
