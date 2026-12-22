import { describe, expect, it } from 'vitest'
import { pickRange } from '#shared/utils/slotRange'

// 規則來源：設計稿「選時段」說明、功能清單 B2
// 點一下開始的時段，再點結束的時段，中間會自動連起來，最多連續 3 小時。
const free = [15, 16, 17, 18, 19] // 能選的整點（18 之後也空著）

describe('pickRange 選連續時段', () => {
  it('還沒選：點哪個就選哪個', () => {
    expect(pickRange(null, 15, free)).toEqual({ range: { start: 15, end: 15 }, warning: null })
  })

  it('選了一個，再點後面的：中間連起來', () => {
    expect(pickRange({ start: 15, end: 15 }, 16, free)).toEqual({ range: { start: 15, end: 16 }, warning: null })
  })

  it('往前點也可以', () => {
    expect(pickRange({ start: 17, end: 17 }, 15, free)).toEqual({ range: { start: 15, end: 17 }, warning: null })
  })

  it('超過 3 小時：選到 3 小時為止並提醒', () => {
    expect(pickRange({ start: 15, end: 15 }, 19, free)).toEqual({ range: { start: 15, end: 17 }, warning: 'max' })
  })

  it('中間有不能選的時段：改從點的那個重新開始', () => {
    expect(pickRange({ start: 15, end: 15 }, 18, [15, 16, 18, 19])).toEqual({ range: { start: 18, end: 18 }, warning: null })
  })

  it('再點一次同一個：取消', () => {
    expect(pickRange({ start: 15, end: 15 }, 15, free)).toEqual({ range: null, warning: null })
  })

  // 11/30 使用者回報：選 11～12 再點 13，原本會跳成只剩 13
  it('已經選好一段，再點後面的：接著延伸', () => {
    expect(pickRange({ start: 15, end: 16 }, 17, free)).toEqual({ range: { start: 15, end: 17 }, warning: null })
  })

  it('已經選好一段，再點前面的：往前延伸', () => {
    expect(pickRange({ start: 15, end: 16 }, 14, [14, ...free])).toEqual({ range: { start: 14, end: 16 }, warning: null })
  })

  it('已經選好一段，再點外面的會超過 3 小時：重新開始', () => {
    expect(pickRange({ start: 15, end: 16 }, 18, free)).toEqual({ range: { start: 18, end: 18 }, warning: null })
    expect(pickRange({ start: 15, end: 17 }, 18, free)).toEqual({ range: { start: 18, end: 18 }, warning: null })
  })

  // 選好之後畫面重新查詢，原本選的其中一格被別人訂走了
  it('已經選好一段，再點外面的但連起來有不能選的：重新開始', () => {
    expect(pickRange({ start: 15, end: 16 }, 17, [15, 17, 18])).toEqual({ range: { start: 17, end: 17 }, warning: null })
  })

  // 11/30 使用者回報：選 16～18 再點 17，原本會跳成只剩 17
  it('已經選好一段，點這段裡面的：縮短到點的那個為止', () => {
    expect(pickRange({ start: 16, end: 18 }, 17, free)).toEqual({ range: { start: 16, end: 17 }, warning: null })
  })

  it('已經選好一段，點開頭那個：只留開頭', () => {
    expect(pickRange({ start: 16, end: 18 }, 16, free)).toEqual({ range: { start: 16, end: 16 }, warning: null })
  })

  it('已經選好一段，點結尾那個：不變', () => {
    expect(pickRange({ start: 16, end: 18 }, 18, free)).toEqual({ range: { start: 16, end: 18 }, warning: null })
  })

  it('點不能選的時段：不變', () => {
    expect(pickRange({ start: 15, end: 15 }, 14, free)).toEqual({ range: { start: 15, end: 15 }, warning: null })
  })
})
