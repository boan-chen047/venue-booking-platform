// GET /api/admin/announcements：公告列表（04 API 表 D5）。包含還沒開始和已經結束的，依開始時間由新到舊。
import type { AdminAnnouncements } from '#shared/types/admin'

export default defineEventHandler(async (event): Promise<AdminAnnouncements> => {
  await requireAdmin(event)

  const { data, error } = await useDb().from('announcements')
    .select('id, title, content, starts_at, ends_at').order('starts_at', { ascending: false }).limit(200)
  if (error) dbError('admin.announcements.list', error)

  const now = Date.now()
  return {
    items: (data ?? []).map(a => ({
      id: a.id,
      title: a.title,
      content: a.content,
      starts_at: new Date(a.starts_at).toISOString(),
      ends_at: new Date(a.ends_at).toISOString(),
      state: Date.parse(a.ends_at) <= now ? 'ended' : Date.parse(a.starts_at) > now ? 'upcoming' : 'showing',
    })),
  }
})
