// 「要登入才能看」的頁面用（我的預約、預約明細、付款結果…）：definePageMeta({ middleware: 'member' })
//   訪客 → 去登入，登入完回到這一頁
//   LINE 登入了但還沒完成註冊 → 去第一次登入頁，填完回到這一頁
// 這只是讓畫面導向正確的地方；真正擋資料的是後端 API（requireMember）。
import { WELCOME_PATH } from '#shared/utils/paths'

export default defineNuxtRouteMiddleware((to) => {
  const { auth } = useMe()
  if (auth.value.state === 'member') return
  if (auth.value.state === 'onboarding') return navigateTo(`${WELCOME_PATH}?redirect=${encodeURIComponent(to.fullPath)}`)
  return navigateTo(`/api/auth/line?redirect=${encodeURIComponent(to.fullPath)}`, { external: true })
})
