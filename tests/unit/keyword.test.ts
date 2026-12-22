// 後台查詢的模糊比對（shared/utils/keyword.ts，12/22）
import { describe, expect, it } from 'vitest'
import { matchesKeyword, normalizeKeyword } from '#shared/utils/keyword'

describe('normalizeKeyword', () => {
  it('全形轉半形、轉小寫、拿掉空白和分隔符號', () => {
    expect(normalizeKeyword('Ｒ２０２６ 1207－0001')).toBe('r202612070001')
    expect(normalizeKeyword('0911-000-077')).toBe('0911000077')
    expect(normalizeKeyword(' 球場　整修 ')).toBe('球場整修')
  })
})

describe('matchesKeyword', () => {
  it('包含就算（打一部分也找得到）', () => {
    expect(matchesKeyword('整修', '羽球 B 場地板整修，下週一暫停開放一天')).toBe(true)
    expect(matchesKeyword('柏', '陳柏安')).toBe(true)
    expect(matchesKeyword('r20261207', 'R20261207-0001')).toBe(true)
  })

  it('不管大小寫、全形、空白、連字號', () => {
    expect(matchesKeyword('0911000077', '0911-000-077')).toBe(true)
    expect(matchesKeyword('0911-000', '0911000077')).toBe(true)
    expect(matchesKeyword('ｗｉ－ｆｉ', 'WiFi 免費')).toBe(true)
    expect(matchesKeyword('羽球 B', '羽球B場')).toBe(true)
  })

  it('任何一個欄位有就算；欄位是空的、null 跳過', () => {
    expect(matchesKeyword('水壺', '新增飲水機', null, '請自備水壺。')).toBe(true)
    expect(matchesKeyword('水壺', null, undefined, '')).toBe(false)
  })

  it('沒打關鍵字（空的、只有空白）一律算', () => {
    expect(matchesKeyword('', '任何東西')).toBe(true)
    expect(matchesKeyword('   ', null)).toBe(true)
    expect(matchesKeyword(undefined)).toBe(true)
  })

  it('沒有的就不算', () => {
    expect(matchesKeyword('颱風', '羽球 B 場地板整修')).toBe(false)
  })
})
