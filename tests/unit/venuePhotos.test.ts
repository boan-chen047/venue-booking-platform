import { describe, expect, it } from 'vitest'
import { detectPhotoType, isPhotoPathOf, photoName, photoPath, photoPathFromUrl } from '#shared/utils/venuePhotos'
import { auditChanges } from '#shared/utils/auditText'

// 規則來源：02「場地照片」、D1 規則 5、migration 018
// 照片在 Storage 的路徑裡存了原始檔名（base64url），後台和操作紀錄從網址就看得到「正面.jpg」
const BASE = 'https://example.supabase.co/storage/v1/object/public/venue-photos/'

describe('photoPath／photoName 照片路徑與檔名', () => {
  it('中文檔名存進路徑後解得回來，路徑只有英數和 _ -', () => {
    const path = photoPath(3, '正面.jpg', 'image/jpeg', '0123456789ab')
    expect(path).toMatch(/^venues\/3\/0123456789ab_[A-Za-z0-9_-]+\.jpg$/)
    expect(photoName(BASE + path)).toBe('正面.jpg')
  })

  it('副檔名照格式決定，不照檔名（.JPEG、亂寫的副檔名都一樣）', () => {
    expect(photoPath(3, 'a.JPEG', 'image/jpeg', '0123456789ab')).toMatch(/\.jpg$/)
    expect(photoPath(3, 'a.png', 'image/webp', '0123456789ab')).toMatch(/\.webp$/)
  })

  it('不收的格式丟錯（GIF）', () => {
    expect(() => photoPath(3, 'a.gif', 'image/gif', '0123456789ab')).toThrow()
  })

  it('沒有檔名用「照片.副檔名」；太長的只留前 60 個字', () => {
    expect(photoName(BASE + photoPath(3, '   ', 'image/png', '0123456789ab'))).toBe('照片.png')
    const long = '字'.repeat(80)
    expect(photoName(BASE + photoPath(3, long, 'image/png', '0123456789ab'))).toBe('字'.repeat(60))
  })

  it('解不出來的網址（舊資料、別的網站）顯示「照片」', () => {
    expect(photoName('https://example.com/a.jpg')).toBe('照片')
    expect(photoName(`${BASE}venues/3/0123456789ab_%%%.jpg`)).toBe('照片')
    expect(photoName(`${BASE}venues/3/0123456789ab_____.jpg`)).toBe('照片')
  })
})

describe('isPhotoPathOf 只收這個場地、我們產生的路徑', () => {
  const path = photoPath(3, '正面.jpg', 'image/jpeg', '0123456789ab')

  it('這個場地的路徑可以', () => {
    expect(isPhotoPathOf(3, path)).toBe(true)
  })

  it('別的場地、往上跳的路徑、別的副檔名都不行', () => {
    expect(isPhotoPathOf(4, path)).toBe(false)
    expect(isPhotoPathOf(3, 'venues/3/../4/0123456789ab_a.jpg')).toBe(false)
    expect(isPhotoPathOf(3, 'venues/3/0123456789ab_a.html')).toBe(false)
    expect(isPhotoPathOf(3, 'venues/30/0123456789ab_a.jpg')).toBe(false)
  })
})

describe('photoPathFromUrl 公開網址 → 路徑', () => {
  it('我們儲存空間的網址取出路徑，別的回 null', () => {
    expect(photoPathFromUrl(`${BASE}venues/3/x.jpg`)).toBe('venues/3/x.jpg')
    expect(photoPathFromUrl('https://example.com/venues/3/x.jpg')).toBeNull()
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

describe('detectPhotoType 用檔案開頭認格式（第 1 輪審查）', () => {
  const bytes = (...b: number[]) => new Uint8Array([...b, ...Array(12).fill(0)].slice(0, Math.max(12, b.length)))
  const ascii = (s: string) => [...s].map(c => c.charCodeAt(0))

  it('JPG、PNG、WebP 認得出來', () => {
    expect(detectPhotoType(bytes(0xFF, 0xD8, 0xFF, 0xE0))).toBe('image/jpeg')
    expect(detectPhotoType(bytes(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A))).toBe('image/png')
    expect(detectPhotoType(bytes(...ascii('RIFF'), 0x22, 0, 0, 0, ...ascii('WEBP')))).toBe('image/webp')
  })

  it('GIF、網頁、只有 RIFF 不是 WebP 的（例如 WAV）、空檔案都認不出來', () => {
    expect(detectPhotoType(bytes(...ascii('GIF89a')))).toBeNull()
    expect(detectPhotoType(bytes(...ascii('<!doctype ')))).toBeNull()
    expect(detectPhotoType(bytes(...ascii('RIFF'), 0x22, 0, 0, 0, ...ascii('WAVE')))).toBeNull()
    expect(detectPhotoType(new Uint8Array())).toBeNull()
  })
})
