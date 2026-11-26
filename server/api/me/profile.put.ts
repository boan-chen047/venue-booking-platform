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

  // 第一次登入：建立帳號。
  // 用 upsert（有就更新、沒有就新增）而且以 line_user_id 判斷：連按兩次、或開兩個分頁同時送出，也只會有一個帳號。
  const { data, error } = await db.from('users')
    .upsert({
      line_user_id: auth.line.lineUserId,
      line_display_name: auth.line.lineDisplayName,
      name,
      phone,
      privacy_agreed_at: new Date().toISOString(),
    }, { onConflict: 'line_user_id' })
    .select('id, name, phone, role, is_line_friend, suspended_at, suspend_reason, banned_until, ban_reason, token_version')
    .single()
  if (error) dbError('profile.create', error)

  clearSignup(event)
  await setSession(event, { userId: data.id, tokenVersion: data.token_version })
  return toMeResponse({
    state: 'member',
    user: {
      id: data.id, name, phone, role: data.role === 'admin' ? 'admin' : 'customer', is_line_friend: data.is_line_friend,
      suspended_at: data.suspended_at, suspend_reason: data.suspend_reason, banned_until: data.banned_until, ban_reason: data.ban_reason,
    },
  })
})
