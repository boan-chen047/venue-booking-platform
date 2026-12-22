import { describe, expect, it } from 'vitest'
import { AUDIT_ACTIONS, auditActionText, auditChanges } from '#shared/utils/auditText'

// 操作紀錄的文字（shared/utils/auditText.ts）：每種欄位怎麼顯示、順序、隱藏的欄位。

describe('auditActionText', () => {
  it('不認得的操作：照原本的代碼顯示', () => {
    expect(auditActionText('something.new')).toBe('something.new')
  })
})

describe('auditChanges 欄位的顯示', () => {
  it.each([
    ['open_hour', 9, '開門 09:00'],
    ['close_hour', 21, '關門 21:00'],
    ['start_hour', 0, '開始 00:00'],
    ['end_hour', '24', '結束 24:00'],
    ['price_per_hour', 300, '價格（每小時） $300'],
    ['capacity', 12, '可容納人數 12 人'],
    ['is_active', true, '狀態 啟用'],
    ['is_active', false, '狀態 停用'],
    ['status', 'success', '結果 成功'],
    ['status', 'failed', '結果 失敗'],
    ['status', 'pending', '結果 待付款'],
    ['status', 'succeeded', '結果 退款成功'],
    ['status', 'something', '結果 something'],
    ['failure_reason', 'invalid_account', '失敗原因 帳號有誤'],
    ['ban_reason', 'cancel_limit', '禁約原因 一天內取消太多次'],
    ['ban_reason', 'unpaid', '禁約原因 未付款累計 3 次'],
    ['ban_reason', 'anything', '禁約原因 未付款累計 3 次'],
    ['unpaid_count', 3, '本月未付款 3 次'],
    ['banned_until', '2026-12-31T16:00:00Z', '禁約到 2027/01/01 00:00'],
    ['period', '2026-12-20', '備份日期 2026-12-20'],
    ['custom_field', 'x', 'custom_field x'],
  ])('%s = %j → %s', (key, value, expected) => {
    expect(auditChanges(null, { [key]: value })).toEqual([expected])
  })

  it.each([null, undefined, ''])('值是 %j：（空）', (value) => {
    expect(auditChanges({ reason: value }, { reason: '地板保養' })).toEqual(['原因 （空） → 地板保養'])
  })

  it('數字 0 不是空的', () => {
    expect(auditChanges(null, { unpaid_count: 0 })).toEqual(['本月未付款 0 次'])
  })
})

describe('auditChanges 修改前後', () => {
  it('新增（修改前是空的）：只寫新的值', () => {
    expect(auditChanges(null, { name: '測試用籃球場' })).toEqual(['名稱 測試用籃球場'])
  })

  it('刪除（修改後是空的）：只寫原本的值', () => {
    expect(auditChanges({ reason: '地板保養' }, null)).toEqual(['原因 地板保養'])
  })

  it('修改前後一樣的欄位只寫一次', () => {
    expect(auditChanges({ name: 'A', capacity: 10 }, { name: 'A', capacity: 12 })).toEqual(['名稱 A', '可容納人數 10 人 → 12 人'])
  })

  it('只有一邊有的欄位：另一邊顯示（空）', () => {
    expect(auditChanges({ name: 'A' }, { name: 'A', notes: '禁止穿釘鞋' })).toEqual(['名稱 A', '注意事項 （空） → 禁止穿釘鞋'])
  })

  it('照固定順序排，不照資料庫給的順序；不認得的欄位排最後', () => {
    expect(auditChanges(null, { zzz: 1, reason: '保養', end_hour: 12, date: '2026-12-21', start_hour: 10 }))
      .toEqual(['日期 2026-12-21', '開始 10:00', '結束 12:00', '原因 保養', 'zzz 1'])
  })

  it('內部編號、照片網址不顯示', () => {
    expect(auditChanges(null, { venue_id: 3, photo_url: 'https://x/y.png', photo: 'y.png' })).toEqual(['照片 y.png'])
  })

  it('兩邊都是空的：沒有任何一行', () => {
    expect(auditChanges(null, null)).toEqual([])
    expect(auditChanges({}, {})).toEqual([])
  })
})

describe('auditChanges 照片的操作紀錄', () => {
  it('上傳：照片檔名和第幾張，不顯示完整網址', () => {
    expect(auditChanges(null, { photo: '正面.jpg', position: 1, photo_url: 'https://…' })).toEqual(['照片 正面.jpg', '位置 第 1 張'])
  })

  it('調整順序：前後一樣的檔名只寫一次，位置寫「第 2 張 → 第 1 張」', () => {
    expect(auditChanges({ photo: '側面.png', position: 2 }, { photo: '側面.png', position: 1 })).toEqual(['照片 側面.png', '位置 第 2 張 → 第 1 張'])
  })

  it('其他修改照舊顯示「前 → 後」', () => {
    expect(auditChanges({ price_per_hour: 300 }, { price_per_hour: 350 })).toEqual(['價格（每小時） $300 → $350'])
  })
})

describe('會員管理的操作紀錄（D4、E3）', () => {
  it('三種操作有中文，也會出現在類型選單', () => {
    expect(auditActionText('user.suspend')).toBe('停權')
    expect(auditActionText('user.unsuspend')).toBe('解除停權')
    expect(auditActionText('user.lift_ban')).toBe('提前解除禁約')
    expect(Object.keys(AUDIT_ACTIONS)).toEqual(expect.arrayContaining(['user.suspend', 'user.unsuspend', 'user.lift_ban']))
  })

  it('停權：修改前是空的，修改後有原因', () => {
    expect(auditChanges(null, { reason: '多次惡意占用' })).toEqual(['原因 多次惡意占用'])
  })

  it('解除停權：修改前有原因，修改後是空的', () => {
    expect(auditChanges({ reason: '多次惡意占用' }, null)).toEqual(['原因 多次惡意占用'])
  })

  // 修改前後都有東西：只在修改前的欄位寫成「→ （空）」，看得出禁約被清掉了
  it('提前解除未付款禁約：禁約到哪天、原因被清掉，未付款 3 → 0 次', () => {
    expect(auditChanges(
      { banned_until: '2026-12-06T06:15:00Z', ban_reason: 'unpaid', unpaid_count: 3 },
      { unpaid_count: 0 },
    )).toEqual(['禁約到 2026/12/06 14:15 → （空）', '禁約原因 未付款累計 3 次 → （空）', '本月未付款 3 次 → 0 次'])
  })

  it('提前解除取消太多次的禁約', () => {
    expect(auditChanges(
      { banned_until: '2026-11-09T02:00:00Z', ban_reason: 'cancel_limit', unpaid_count: 0 },
      { unpaid_count: 0 },
    )).toEqual(['禁約到 2026/11/09 10:00 → （空）', '禁約原因 一天內取消太多次 → （空）', '本月未付款 0 次'])
  })
})

// 公告（D5，migration 025；12/22 起到分，migration 026）
describe('公告的操作紀錄（D5）', () => {
  it('四種操作有中文，也會出現在類型選單', () => {
    expect(auditActionText('announcement.create')).toBe('發布公告')
    expect(auditActionText('announcement.update')).toBe('修改公告')
    expect(auditActionText('announcement.delete')).toBe('刪除公告')
    expect(auditActionText('announcement.move')).toBe('調整公告順序')
    expect(Object.keys(AUDIT_ACTIONS)).toEqual(expect.arrayContaining(['announcement.create', 'announcement.update', 'announcement.delete', 'announcement.move']))
  })

  it('發布：內容、備註、開始日、結束日，日期寫成 2026/11/06', () => {
    expect(auditChanges(null, { title: '球場整修', note: '整修三天', start_date: '2026-11-06', end_date: '2026-11-08' }))
      .toEqual(['內容 球場整修', '備註 整修三天', '開始日 2026/11/06', '結束日 2026/11/08'])
  })

  it('修改：前後一樣的內容只寫一次，改了的寫「前 → 後」', () => {
    expect(auditChanges({ title: '球場整修', end_date: '2026-11-08' }, { title: '球場整修', end_date: '2026-11-10' }))
      .toEqual(['內容 球場整修', '結束日 2026/11/08 → 2026/11/10'])
  })

  it('刪除：沒有備註顯示（空）', () => {
    expect(auditChanges({ title: '球場整修', note: '', start_date: '2026-11-06', end_date: '2026-11-08' }, null))
      .toEqual(['內容 球場整修', '備註 （空）', '開始日 2026/11/06', '結束日 2026/11/08'])
  })

  it('12/22 起到分（migration 026）：開始照記的時間，「顯示到」是消失前的最後一分鐘', () => {
    expect(auditChanges(null, { title: '球場整修', note: '', starts_at: '2026-11-06 09:15', ends_at: '2026-11-09 00:00' }))
      .toEqual(['內容 球場整修', '備註 （空）', '開始 2026/11/06 09:15', '顯示到 2026/11/08 23:59'])
    expect(auditChanges({ title: '球場整修', ends_at: '2026-11-08 18:31' }, { title: '球場整修', ends_at: '2026-11-08 20:01' }))
      .toEqual(['內容 球場整修', '顯示到 2026/11/08 18:30 → 2026/11/08 20:00'])
  })

  it('調整順序：「順序 第 2 則 → 第 1 則」', () => {
    expect(auditChanges({ title: '颱風停館', order: 2 }, { title: '颱風停館', order: 1 })).toEqual(['內容 颱風停館', '順序 第 2 則 → 第 1 則'])
  })
})
