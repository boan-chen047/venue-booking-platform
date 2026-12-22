import { describe, expect, it } from 'vitest'
import { previousMonth } from '../../../../server/utils/backup'

// 資料備份（server/utils/backup.ts）裡的純函式。上傳、刪舊檔由 BDD E4 檢查。

describe('previousMonth 上個月（每月 1 日的月報表）', () => {
  it.each([
    ['2026-12-01', '2026-11'],
    ['2026-01-01', '2025-12'],
    ['2026-10-15', '2026-09'],
    ['2026-03-01', '2026-02'],
  ])('%s → %s', (date, expected) => {
    expect(previousMonth(date)).toBe(expected)
  })
})
