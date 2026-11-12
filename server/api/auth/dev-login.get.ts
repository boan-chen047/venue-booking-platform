// GET /api/auth/dev-login?line_user_id=&name=&redirect=：開發用的登入入口。
//
// ⚠ 只在開發模式（pnpm dev）存在，正式環境回 404。
// 用途：不用真的操作 LINE 登入頁，直接指定「我是哪個 LINE 使用者」。
//   * 本機還沒設 LINE 金鑰時也能開發
//   * BDD 情境要測「第一次登入的小美」「被停權的小明」，自動測試沒辦法操作 LINE 的畫面
// 它只跳過「跟 LINE 確認身分」那一段，之後呼叫的是跟真的 LINE 登入同一個 completeLogin，
// 所以找帳號、發憑證、導去第一次登入頁的行為完全一樣。
import { safeRedirect } from '#shared/utils/redirect'

export default defineEventHandler(async (event) => {
  if (!import.meta.dev) throw createError({ statusCode: 404, statusMessage: 'Not Found' })

  const q = getQuery(event)
  const userId = typeof q.line_user_id === 'string' ? q.line_user_id.trim() : ''
  // 假的 LINE 編號一律 dev- 或 test- 開頭：真的 LINE 編號是 U 開頭，這樣假帳號永遠不會撞到真人
  if (!/^(dev|test)-[A-Za-z0-9-]{1,60}$/.test(userId)) {
    throw createError({ statusCode: 400, statusMessage: 'VALIDATION_FAILED', message: 'line_user_id 要是 dev- 或 test- 開頭' })
  }
  const displayName = typeof q.name === 'string' && q.name.trim() ? q.name.trim().slice(0, 50) : userId

  return sendRedirect(event, await completeLogin(event, { userId, displayName }, safeRedirect(q.redirect)))
})
