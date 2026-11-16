// 目前是誰在用網站。資料來自後端的 GET /api/me（登入憑證在 httpOnly Cookie，前端讀不到也不用管）。
import type { Member, MeResponse } from '#shared/types/me'

export type Me = Member

export function useMe() {
  // 用 useRouter 不用 useRoute：中介程式（middleware/member.ts、admin.ts）也會呼叫 useMe，
  // 在中介程式裡 useRoute 拿到的是換頁前的網址，Nuxt 會警告（E2005）。要用時才讀 currentRoute，拿到的是當下的網址
  const router = useRouter()

  // useState：伺服器端算好的結果會帶到瀏覽器，所有元件共用同一份
  // 由 app/plugins/me.ts 在每次載入網頁時填入
  const auth = useState<MeResponse>('me', () => ({ state: 'guest' }))

  /** 已完成註冊的顧客；訪客、還沒完成第一次登入的人是 null */
  const me = computed<Me | null>(() => (auth.value.state === 'member' ? auth.value : null))

  /** 重新向後端問一次（伺服器端算畫面時，要把瀏覽器帶來的 Cookie 一起轉送，useRequestFetch 會處理） */
  async function refresh() {
    auth.value = await useRequestFetch()<MeResponse>('/api/me')
  }

  /**
   * 去登入。會離開這個網站到 LINE 登入頁，登入完回到 redirect 指定的頁面（沒給就是現在這一頁）。
   * 第一次登入的人會先被帶去 /welcome 同意隱私權說明、填姓名電話，填完再回到 redirect（A1）。
   */
  function login(redirect: string = router.currentRoute.value.fullPath) {
    // external：這是後端的網址，不是前端的頁面，要讓瀏覽器真的跳過去
    return navigateTo(`/api/auth/line?redirect=${encodeURIComponent(redirect)}`, { external: true })
  }

  async function logout() {
    await $fetch('/api/auth/logout', { method: 'POST' })
    auth.value = { state: 'guest' }
  }

  return { auth, me, refresh, login, logout }
}
