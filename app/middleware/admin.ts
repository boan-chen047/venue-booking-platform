// 管理後台的頁面用（/admin 底下全部）：definePageMeta({ layout: 'admin', middleware: 'admin' })
//   訪客 → 去登入，登入完回到這一頁
//   已登入但不是管理者 → 當成沒有這一頁（404），不讓人知道後台有哪些網址
// 這只是讓畫面導向正確的地方；真正擋資料的是後端 API（requireAdmin）。
import { WELCOME_PATH } from '#shared/utils/paths'

export default defineNuxtRouteMiddleware((to) => {
  const { auth } = useMe()
  if (auth.value.state === 'guest') return navigateTo(`/api/auth/line?redirect=${encodeURIComponent(to.fullPath)}`, { external: true })
  if (auth.value.state === 'onboarding') return navigateTo(`${WELCOME_PATH}?redirect=${encodeURIComponent(to.fullPath)}`)
  if (auth.value.role !== 'admin') return abortNavigation(createError({ statusCode: 404, statusMessage: 'Page Not Found' }))
})
