// 目前登入的顧客。現在先用假資料讓畫面能做；接上 LINE 登入後改成向後端 GET /api/me 取得。
export interface Me {
  id: number
  name: string
  role: 'customer' | 'admin'
}

export function useMe() {
  // useState 讓伺服器端和瀏覽器端看到同一份，所有元件共用
  const me = useState<Me | null>('me', () => null)

  /**
   * 登入。⚠ 現在是假的：直接當成王小明登入。
   * 接上 LINE 後改成導到 /api/auth/line（帶 redirect），登入完回到原頁繼續原本的動作（A1）。
   */
  async function login(): Promise<boolean> {
    me.value = { id: 1, name: '王小明', role: 'customer' }
    return true
  }

  return { me, login }
}
