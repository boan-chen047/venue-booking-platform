import { describe, expect, it } from 'vitest'
import { maskName, maskPhone } from '../../../../shared/utils/mask'

describe('maskName 姓名遮罩', () => {
  it('三個字遮中間', () => expect(maskName('王小明')).toBe('王＊明'))
  it('兩個字遮後面', () => expect(maskName('王明')).toBe('王＊'))
  it('四個字以上只留頭尾', () => expect(maskName('歐陽小明')).toBe('歐＊＊明'))
  it('一個字不遮', () => expect(maskName('王')).toBe('王'))
  it('去掉前後空白', () => expect(maskName(' 王小明 ')).toBe('王＊明'))
})

describe('maskPhone 電話遮罩', () => {
  it('手機 10 碼：留前 4 後 3', () => expect(maskPhone('0912345678')).toBe('0912＊＊＊678'))
  it('太短的不遮', () => expect(maskPhone('12345')).toBe('12345'))
})
