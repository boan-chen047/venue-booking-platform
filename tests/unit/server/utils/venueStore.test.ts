import { describe, expect, it } from 'vitest'
import { toVenueDetail, type VenueRow } from '../../../../server/utils/venueStore'

// 場地資料（server/utils/venueStore.ts）裡的純函式。查詢由 BDD 檢查。

describe('toVenueDetail 設備、注意事項拆成一行一項', () => {
  const row: VenueRow = {
    id: 1, name: 'A 羽球場', type: '羽球場', capacity: 12, equipment: '球網\n  羽球拍 4 支  \n\n記分板', notes: '',
    photo_urls: ['a.jpg'], price_per_hour: 300, open_hour: 9, close_hour: 21,
  }

  it('去掉前後空白、跳過空行；其他欄位照舊', () => {
    expect(toVenueDetail(row)).toEqual({ ...row, equipment: ['球網', '羽球拍 4 支', '記分板'].map(text => ({ icon: 'check', text })), notes: [] })
  })

  it('Windows 換行（\\r\\n）也拆得開，不會留下 \\r', () => {
    expect(toVenueDetail({ ...row, notes: '禁止穿釘鞋\r\n請自備毛巾\r\n' }).notes).toEqual(['禁止穿釘鞋', '請自備毛巾'])
  })
})
