// GET /api/announcements：顯示期間內的公告，由新到舊最多 3 則（04 API 表，D5）。
// ⚠ 現在是假資料；接上 Supabase 後改成查 announcements 資料表。
import type { Announcement } from '#shared/types/venue'

export default defineEventHandler((): Announcement[] => [
  { id: 3, text: '11/10 颱風停館，全館暫停開放' },
  { id: 2, text: '11/15 起 2 號場地板整修，暫停一週' },
  { id: 1, text: '11/20 桌球 2 號桌更換球網，暫停半天' },
])
