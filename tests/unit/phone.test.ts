import { describe, expect, it } from 'vitest'
import { normalizePhone } from '#shared/utils/phone'

// 規則來源：features/A1_LINE登入與第一次登入.feature「手機號碼只收台灣手機，自動去掉空白和連字號」（A1-Q1）
describe('normalizePhone 手機號碼', () => {
  it.each([
    ['0912345678', '0912345678'],
    ['0912-345-678', '0912345678'],
    ['0912 345 678', '0912345678'],
    ['０９１２３４５６７８', '0912345678'], // 全形數字也收，照存摺、名片抄的不該被擋
  ])('「%s」整理成 %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected)
  })

  it.each(['12345', '091234567', '09123456789', '0812345678', '09１2abc678', ''])('「%s」不是台灣手機，回傳 null', (input) => {
    expect(normalizePhone(input)).toBeNull()
  })
})
