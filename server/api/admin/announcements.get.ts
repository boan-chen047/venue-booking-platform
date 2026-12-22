// GET /api/admin/announcements：公告列表（04 API 表 D5）。
// 還沒結束的（顯示中、還沒開始）照首頁的順序排在前面（12/21 改成手動排序）；已經結束的排在後面，最近結束的在前，最多 100 則。
import type { AdminAnnouncements } from '#shared/types/admin'
import { announcementState, announcementTimes } from '#shared/utils/announcement'

const COLUMNS = 'id, title, content, starts_at, ends_at'

export default defineEventHandler(async (event): Promise<AdminAnnouncements> => {
  await requireAdmin(event)

  const db = useDb()
  const nowIso = new Date().toISOString()
  const [open, ended] = await Promise.all([
    db.from('announcements').select(COLUMNS).gt('ends_at', nowIso).order('sort_order').order('id'),
    db.from('announcements').select(COLUMNS).lte('ends_at', nowIso).order('ends_at', { ascending: false }).limit(100),
  ])
  if (open.error) dbError('admin.announcements.list', open.error)
  if (ended.error) dbError('admin.announcements.list', ended.error)

  const now = Date.now()
  return {
    items: [...open.data, ...ended.data].map((a) => {
      const starts = new Date(a.starts_at).toISOString()
      const ends = new Date(a.ends_at).toISOString()
      return {
        id: a.id,
        title: a.title,
        note: a.content,
        starts_at: starts,
        ends_at: ends,
        ...announcementTimes(starts, ends),
        state: announcementState(starts, ends, now),
      }
    }),
  }
})
