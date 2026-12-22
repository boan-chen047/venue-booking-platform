import { describe, expect, it } from 'vitest'
import { AUDIT_ACTIONS, auditActionText, auditChanges } from '#shared/utils/auditText'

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

// 公告（D5，migration 025）的操作紀錄。這個檔是 auditText 的測試（會員管理之外也放在這裡）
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

