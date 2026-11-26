import { describe, expect, it } from 'vitest'
import { MOCK_BANK_CODE, mockBankOutcome } from '../../server/utils/bank'

// 模擬銀行的測試帳號（11/26 決定）：只有台北富邦 012 的 4 個固定帳號會出現特殊結果，其他一律成功
describe('mockBankOutcome：模擬銀行看帳號決定轉帳結果', () => {
  it.each([
    ['123456789000', 'invalid_account'],
    ['123456789997', 'never_transferred'],
    ['123456789998', 'second_try'],
    ['123456789999', 'timeout_transferred'],
    ['123456789012', 'success'],
  ])('台北富邦 012 的 %s → %s', (account, outcome) => {
    expect(mockBankOutcome(MOCK_BANK_CODE, account)).toBe(outcome)
  })

  it('別家銀行就算帳號尾數一樣，也一律成功（顧客隨便填不會剛好碰到失敗）', () => {
    expect(mockBankOutcome('007', '12345678000')).toBe('success')
    expect(mockBankOutcome('822', '123456789999')).toBe('success')
  })

  it('台北富邦的其他帳號，尾數是 000 也成功：只認完整的測試帳號', () => {
    expect(mockBankOutcome(MOCK_BANK_CODE, '987654321000')).toBe('success')
  })
})
