// 把登入狀態換成 GET /api/me、PUT /api/me/profile 回給前端的格式。
import type { MeResponse } from '#shared/types/me'
import type { Auth } from './currentUser'

export function toMeResponse(auth: Auth, now: Date = new Date()): MeResponse {
  if (auth.state === 'guest') return { state: 'guest' }
  if (auth.state === 'onboarding') return { state: 'onboarding', line_display_name: auth.line.lineDisplayName }
  const u = auth.user
  // 已經過期的禁約不算禁約
  const banned = !!u.banned_until && new Date(u.banned_until).getTime() > now.getTime()
  return {
    state: 'member',
    id: u.id,
    name: u.name,
    phone: u.phone,
    role: u.role,
    is_line_friend: u.is_line_friend,
    suspended_reason: u.suspended_at ? (u.suspend_reason ?? '') : null,
    banned_until: banned ? new Date(u.banned_until!).toISOString() : null,
    // 11/26 以前被禁約的人原因是空的，當成未付款禁約
    ban_reason: banned ? (u.ban_reason === 'cancel_limit' ? 'cancel_limit' : 'unpaid') : null,
  }
}
