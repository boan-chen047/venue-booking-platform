import { describe, expect, it } from 'vitest'
import { safeRedirect } from '#shared/utils/redirect'

describe('safeRedirect：登入後只能導回本站的頁面', () => {
  it.each([
    ['/'],
    ['/venues/1'],
    ['/venues/1/book?date=2026-11-10&hour=18&hours=2'],
    ['/my/bookings'],
  ])('站內路徑 %s 原樣放行', (path) => {
    expect(safeRedirect(path)).toBe(path)
  })

  it.each([
    ['https://evil.example/login', '完整網址'],
    ['//evil.example', '兩個斜線開頭會被當成另一個網站'],
    ['/\\evil.example', '斜線加反斜線也會'],
    ['venues/1', '不是 / 開頭'],
    ['javascript:alert(1)', 'javascript: 網址'],
    ['/venues/1\n//evil.example', '夾了換行'],
    ['/api/auth/line', '導回 API'],
    ['', '空字串'],
  ])('%s（%s）→ 回首頁', (input) => {
    expect(safeRedirect(input)).toBe('/')
  })

  it('不是字串（沒帶、帶了陣列）→ 回首頁', () => {
    expect(safeRedirect(undefined)).toBe('/')
    expect(safeRedirect(['/a', '/b'])).toBe('/')
  })

  it('太長的路徑 → 回首頁', () => {
    expect(safeRedirect('/' + 'a'.repeat(600))).toBe('/')
  })
})
