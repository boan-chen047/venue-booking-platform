// PUT /api/me/profile（04 API 表 A1）
//   第一次登入：同意隱私權說明、填姓名電話 → 這時才建立帳號，並發登入憑證
//   之後：修改姓名電話（已開的收據不跟著改，收據上的姓名另外存在 payments、refunds）
// 電話只收台灣手機（09 開頭共 10 碼），自動去掉空白和「-」（A1-Q1）。
import type { MeResponse, ProfileBody } from '#shared/types/me'
import { normalizePhone } from '#shared/utils/phone'

const NAME_MAX = 50

export default defineEventHandler(async (event): Promise<MeResponse> => {
  const auth = await getAuth(event)
  if (auth.state === 'guest') throw createError({ statusCode: 401, statusMessage: 'UNAUTHENTICATED', data: { code: 'UNAUTHENTICATED' } })

  const body = (await readBody<Partial<ProfileBody>>(event)) ?? {}
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const phone = typeof body.phone === 'string' ? normalizePhone(body.phone) : null

  // 哪些欄位不對，一次全部回給前端（04：VALIDATION_FAILED 的 errors 列出哪些欄位）
  const errors: Record<string, string> = {}
  if (!name) errors.name = '請輸入姓名'
  else if (name.length > NAME_MAX) errors.name = `姓名最多 ${NAME_MAX} 個字`
  if (!phone) errors.phone = '請輸入正確的手機號碼'
  if (auth.state === 'onboarding' && body.agree !== true) errors.agree = '請先同意隱私權說明'
  if (Object.keys(errors).length || !phone) {
    throw createError({ statusCode: 400, statusMessage: 'VALIDATION_FAILED', data: { code: 'VALIDATION_FAILED', errors } })
  }

  const db = useDb()

  if (auth.state === 'member') {
    const { error } = await db.from('users').update({ name, phone }).eq('id', auth.user.id)
    if (error) dbError('profile.update', error)
    return toMeResponse({ state: 'member', user: { ...auth.user, name, phone } })
  }

  // 停權或禁約中刪除帳號、又用同一個 LINE 回來：新帳號套上一樣的限制（A2 規則 5、A2-Q2）
  const carried = await carriedRestrictions(auth.line.lineUserId)

  // 第一次登入：建立帳號。
  // 用 upsert（有就更新、沒有就新增）而且以 line_user_id 判斷：連按兩次、或開兩個分頁同時送出，也只會有一個帳號。
  const { data, error } = await db.from('users')
    .upsert({
      line_user_id: auth.line.lineUserId,
      line_display_name: auth.line.lineDisplayName,
      name,
      phone,
      privacy_agreed_at: new Date().toISOString(),
      ...carried?.fields,
    }, { onConflict: 'line_user_id' })
    .select('id, name, phone, role, is_line_friend, suspended_at, suspend_reason, banned_until, ban_reason, token_version')
    .single()
  if (error) dbError('profile.create', error)
  // 限制已經搬到新帳號：舊帳號的雜湊值清掉，之後新帳號被解除停權、又刪帳號回來，才不會被舊帳號再套一次
  if (carried) {
    const { error: clearError } = await db.from('users').update({ line_id_hash: null }).in('id', carried.fromIds)
    if (clearError) dbError('profile.carry.clear', clearError)
  }

  // 先加了官方帳號好友才來註冊的人：LINE 通知來的時候還沒有帳號，這裡補查一次（E2）
  const isLineFriend = await syncLineFriend({ id: data.id, lineUserId: auth.line.lineUserId, isFriend: data.is_line_friend })

  clearSignup(event)
  await setSession(event, { userId: data.id, tokenVersion: data.token_version })
  return toMeResponse({
    state: 'member',
    user: {
      id: data.id, name, phone, role: data.role === 'admin' ? 'admin' : 'customer', is_line_friend: isLineFriend,
      suspended_at: data.suspended_at, suspend_reason: data.suspend_reason, banned_until: data.banned_until, ban_reason: data.ban_reason,
    },
  })
})

/**
 * 用 LINE 編號的雜湊值找「已刪除、還在停權或禁約中」的舊帳號（04 第三章（四））。
 * 找到就回傳要套到新帳號的欄位：停權照抄原因；禁約取到期日最晚的那個和它的原因。沒找到回 null
 */
async function carriedRestrictions(lineUserId: string): Promise<{ fields: Record<string, string>, fromIds: number[] } | null> {
  const now = new Date().toISOString()
  const { data, error } = await useDb().from('users')
    .select('id, suspended_at, suspend_reason, banned_until, ban_reason')
    .eq('line_id_hash', lineIdHash(lineUserId))
    .not('deleted_at', 'is', null)
    .or(`suspended_at.not.is.null,banned_until.gt.${now}`)
  if (error) dbError('profile.carry.find', error)
  if (!data?.length) return null

  const fields: Record<string, string> = {}
  const suspended = data.find(u => u.suspended_at)
  if (suspended) {
    fields.suspended_at = new Date().toISOString()
    fields.suspend_reason = suspended.suspend_reason ?? ''
  }
  const banned = data.filter(u => u.banned_until && Date.parse(u.banned_until) > Date.now())
    .sort((a, b) => Date.parse(b.banned_until!) - Date.parse(a.banned_until!))[0]
  if (banned) {
    fields.banned_until = banned.banned_until!
    fields.ban_reason = banned.ban_reason === 'cancel_limit' ? 'cancel_limit' : 'unpaid'
  }
  return { fields, fromIds: data.map(u => u.id) }
}
