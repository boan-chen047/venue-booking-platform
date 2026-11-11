// GET /api/venues/{id}：場地詳細資料（04 API 表 B1）。
// ⚠ 現在讀 server/utils/fakeStore.ts；接上 Supabase 後改查 venues 資料表，停用的場地回 404。
import type { VenueDetail } from '#shared/types/venue'
import { CLOSE_HOUR, OPEN_HOUR } from '#shared/utils/slot'

export default defineEventHandler((event): VenueDetail => {
  const id = Number(getRouterParam(event, 'id'))
  const v = VENUES.find(x => x.id === id)
  if (!v) throw createError({ statusCode: 404, statusMessage: 'VENUE_NOT_FOUND' })
  const lines = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean)
  return { ...v, equipment: lines(v.equipment), notes: lines(v.notes), open_hour: OPEN_HOUR, close_hour: CLOSE_HOUR }
})
