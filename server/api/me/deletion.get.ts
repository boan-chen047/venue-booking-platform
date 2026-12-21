// GET /api/me/deletion：現在能不能刪除帳號（04 API 表 A2，A2 規則 1）。
// 按「刪除帳號」時先問這裡：items 是空的才打開確認視窗，不然列出要先處理的預約和退款。
// 真的申請時（DELETE /api/me）資料庫會在鎖住帳號後再檢查一次。
import type { AccountOpenItem, DeletionCheck } from '#shared/types/me'

export default defineEventHandler(async (event): Promise<DeletionCheck> => {
  const user = await requireMember(event)
  const { data, error } = await useDb().rpc('account_open_items', { p_user_id: user.id })
  if (error) dbError('me.deletion.check', error)
  return { items: (data ?? []) as unknown as AccountOpenItem[] }
})
