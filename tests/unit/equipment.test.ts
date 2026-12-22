// 場地設備的圖示（shared/utils/equipment.ts，12/22）
import { describe, expect, it } from 'vitest'
import { auditChanges } from '#shared/utils/auditText'
import { EQUIPMENT_ICONS, equipmentText, parseEquipment, serializeEquipment } from '#shared/utils/equipment'

describe('parseEquipment', () => {
  it('「代號|文字」拆成圖示和文字；沒寫代號的是打勾', () => {
    expect(parseEquipment('aircon|冷氣\n球拍 4 支可借\nnet|球網、網柱')).toEqual([
      { icon: 'aircon', text: '冷氣' },
      { icon: 'check', text: '球拍 4 支可借' },
      { icon: 'net', text: '球網、網柱' },
    ])
  })

  it('以前的資料（一行一項、沒有代號）照舊顯示，全部打勾', () => {
    expect(parseEquipment('冷氣\n防眩燈光')).toEqual([{ icon: 'check', text: '冷氣' }, { icon: 'check', text: '防眩燈光' }])
  })

  it('不認得的代號、文字裡本來就有「|」：整行當文字，不吃掉內容', () => {
    expect(parseEquipment('vip|貴賓室')).toEqual([{ icon: 'check', text: 'vip|貴賓室' }])
    expect(parseEquipment('A|B 兩面場')).toEqual([{ icon: 'check', text: 'A|B 兩面場' }])
    expect(parseEquipment('|冷氣')).toEqual([{ icon: 'check', text: '|冷氣' }])
  })

  it('空行、只有代號沒有文字的跳過；前後空白去掉', () => {
    expect(parseEquipment('  aircon | 冷氣 \n\n   \nwifi|')).toEqual([{ icon: 'aircon', text: '冷氣' }])
    expect(parseEquipment('')).toEqual([])
    expect(parseEquipment(null)).toEqual([])
  })
})

describe('serializeEquipment', () => {
  it('打勾的不寫代號（跟以前的資料一樣），其他寫「代號|文字」', () => {
    expect(serializeEquipment([{ icon: 'aircon', text: '冷氣' }, { icon: 'check', text: '球拍' }])).toBe('aircon|冷氣\n球拍')
  })

  it('沒打字的列跳過；文字裡的換行換成空白；不認得的代號當打勾', () => {
    expect(serializeEquipment([{ icon: 'wifi', text: '  ' }, { icon: 'light', text: '燈光\n很亮' }, { icon: 'evil', text: '冷氣' }])).toBe('light|燈光 很亮\n冷氣')
  })

  it('存進去再拆出來一樣（每一個圖示都試一次）', () => {
    const items = EQUIPMENT_ICONS.map(i => ({ icon: i.key, text: `${i.label}的設備` }))
    expect(parseEquipment(serializeEquipment(items))).toEqual(items)
  })
})

describe('操作紀錄上的設備', () => {
  it('顯示文字和圖示名稱，不顯示代號', () => {
    expect(equipmentText('aircon|冷氣\n球拍')).toBe('冷氣（圖示：冷氣）、球拍')
  })

  it('auditChanges 修改前後都換成看得懂的字', () => {
    expect(auditChanges({ equipment: '冷氣' }, { equipment: 'aircon|冷氣\nwifi|免費 Wi-Fi' }))
      .toEqual(['設備 冷氣 → 冷氣（圖示：冷氣）、免費 Wi-Fi（圖示：Wi-Fi）'])
    expect(auditChanges({ equipment: '冷氣' }, { equipment: '' })).toEqual(['設備 冷氣 → （空）'])
  })
})
