// 目前登入的顧客。現在是開發用的假登入；接上 LINE 登入後改成向後端 GET /api/me 取得。
export interface Me {
  id: number
  name: string
  role: 'customer' | 'admin'
}

// 假登入的身分：對應範例資料裡的 dev-customer（supabase/seed.sql）。id 只是給畫面用，後端不看這個數字
const DEV_ME: Me = { id: 1, name: '王小明', role: 'customer' }

export function useMe() {
  // 後端靠這個 Cookie 知道「現在是王小明」（server/utils/currentUser.ts），所以「你的保留」才認得出來；
  // 重新整理也不會掉登入。只在開發模式有效，正式環境後端不認這個 Cookie。
  const devLogin = useCookie<string | null>('dev_login', { sameSite: 'lax', maxAge: 60 * 60 * 24 * 7 })

  // useState 讓伺服器端和瀏覽器端看到同一份，所有元件共用
  const me = useState<Me | null>('me', () => (import.meta.dev && devLogin.value === 'yes' ? DEV_ME : null))

  /**
   * 登入。⚠ 現在是假的：開發模式直接當成王小明登入；正式環境還沒有登入功能，回 false。
   * 接上 LINE 後改成導到 /api/auth/line（帶 redirect），登入完回到原頁繼續原本的動作（A1）。
   */
  async function login(): Promise<boolean> {
    if (!import.meta.dev) return false
    // 值用 yes 不用 1：Nuxt 會把 '1' 當成數字，寫回瀏覽器時變成帶引號的 "1"，後端就比對不到（實測踩到過）
    devLogin.value = 'yes'
    me.value = DEV_ME
    // useCookie 是在下一輪畫面更新時才把 Cookie 寫進瀏覽器，等它寫好，緊接著送出的預約請求才帶得到
    await nextTick()
    return true
  }

  return { me, login }
}
