// GET /api/announcements：顯示期間內的公告，由新到舊最多 3 則（04 API 表，D5）。
import type { Announcement } from '#shared/types/venue'

export default defineEventHandler((): Promise<Announcement[]> => activeAnnouncements())
