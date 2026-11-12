// 把登入狀態換成 GET /api/me、PUT /api/me/profile 回給前端的格式。
import type { MeResponse } from '#shared/types/me'
import type { Auth } from './currentUser'

export function toMeResponse(auth: Auth, now: Date = new Date()): MeResponse {
  if (auth.state === 'guest') return { state: 'guest' }
  if (auth.state === 'onboarding') return { state: 'onboarding', line_display_name: auth.line.lineDisplayName }
  const u = auth.user
  return {
    state: 'member',
    id: u.id,
    name: u.name,
    phone: u.phone,
    role: u.role,
    is_line_friend: u.is_line_friend,
    suspended_reason: u.suspended_at ? (u.suspend_reason ?? '') : null,
    // 已經過期的禁約不算禁約
    banned_until: u.banned_until && new Date(u.banned_until).getTime() > now.getTime() ? new Date(u.banned_until).toISOString() : null,
  }
}
