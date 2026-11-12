// GET /api/me：自己的資料、角色、是否完成第一次登入、停權與禁約狀態（04 API 表 A1）。
// 訪客也回 200（state: 'guest'），前端每一頁都會問「現在是誰」，沒登入不算錯誤。
import type { MeResponse } from '#shared/types/me'

export default defineEventHandler(async (event): Promise<MeResponse> => toMeResponse(await getAuth(event)))
