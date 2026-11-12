// GET /api/venues/{id}：場地詳細資料（04 API 表 B1）。不存在或已停用的場地回 404。
import type { VenueDetail } from '#shared/types/venue'

export default defineEventHandler(async (event): Promise<VenueDetail> => {
  const v = await getActiveVenue(Number(getRouterParam(event, 'id')))
  if (!v) throw createError({ statusCode: 404, statusMessage: 'NOT_FOUND', data: { code: 'NOT_FOUND' } })
  return toVenueDetail(v)
})
