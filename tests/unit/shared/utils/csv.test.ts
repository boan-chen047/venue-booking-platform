import { describe, expect, it } from 'vitest'
import { toCsv } from '#shared/utils/csv'

describe('toCsv 備份檔的 CSV（E4）', () => {
  it('開頭有 BOM、每列用 \r\n 結尾，Excel 打開中文不會亂碼', () => {
    expect(toCsv([['類別', '金額'], ['預約', 300]])).toBe('\uFEFF類別,金額\r\n預約,300\r\n')
  })

  it('空的格子留空白', () => {
    expect(toCsv([['a', null, undefined, '']])).toBe('\uFEFFa,,,\r\n')
  })

  it('有逗號、引號、換行的整格用引號包起來，裡面的引號寫兩次', () => {
    expect(toCsv([['王,小明', '說"好"', '兩\n行']])).toBe('\uFEFF"王,小明","說""好""","兩\n行"\r\n')
  })

  it('= + - @ 開頭的文字前面加單引號，Excel 不會當成公式執行', () => {
    expect(toCsv([['=1+1', '+886', '-x', '@SUM(A1)']])).toBe("\uFEFF'=1+1,'+886,'-x,'@SUM(A1)\r\n")
  })

  it('負數是數字，不加單引號', () => {
    expect(toCsv([[-300]])).toBe('\uFEFF-300\r\n')
  })
})
