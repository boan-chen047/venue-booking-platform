// POST /api/auth/logout：登出這台裝置（04 API 表 A1）。
// 也用在第一次登入時按「不同意」：把暫存的 LINE 身分清掉，回到訪客。
// 沒登入的人呼叫也回成功，登出本來就該怎麼按都安全。
export default defineEventHandler((event) => {
  clearLogin(event)
  return { ok: true }
})
