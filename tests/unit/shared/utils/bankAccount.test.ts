import { describe, expect, it } from 'vitest'
import { accountLengths, lengthsText, maskAccount, normalizeAccount } from '../../../../shared/utils/bankAccount'

describe('normalizeAccount 整理帳號', () => {
  it('去掉空白和連字號', () => expect(normalizeAccount('1234 5678-9012 345')).toBe('123456789012345'))
  it('全形數字轉半形', () => expect(normalizeAccount('１２３４５６７８９０')).toBe('1234567890'))
  it('有英文字就不接受', () => expect(normalizeAccount('12345A7890')).toBeNull())
  it('空的不接受', () => expect(normalizeAccount('  ')).toBeNull())
})

describe('accountLengths 帳號位數', () => {
  it('位數表有的照表', () => expect(accountLengths({ account_lengths: [14] })).toEqual([14]))
  it('位數表沒有的用 10～14 碼', () => expect(accountLengths({ account_lengths: [] })).toEqual([10, 11, 12, 13, 14]))
})

describe('lengthsText 位數的說法', () => {
  it('一種', () => expect(lengthsText([14])).toBe('14 碼'))
  it('連續的寫成範圍', () => expect(lengthsText([10, 11, 12, 13, 14])).toBe('10～14 碼'))
  it('不連續的列出來', () => expect(lengthsText([14, 12])).toBe('12 或 14 碼'))
})

describe('maskAccount 遮罩帳號', () => {
  it('14 碼：前 3 末 5', () => expect(maskAccount('12345678901234')).toBe('123＊＊＊＊＊＊01234'))
  it('12 碼：前 3 末 5', () => expect(maskAccount('123456789012')).toBe('123＊＊＊＊89012'))
  it('11 碼：前 3 末 4', () => expect(maskAccount('12345678901')).toBe('123＊＊＊＊8901'))
  it('10 碼：前 3 末 3', () => expect(maskAccount('1234567890')).toBe('123＊＊＊＊890'))
})
