// 後台查詢條件放在網址上（12/22 使用者要求做成共用模組，各頁只給設定）：
// 重新整理、上一頁、把網址傳給別人，條件都還在。改一個條件時其他條件留著，空的不放進網址。
// 畫面是 app/components/QueryBar.vue；比對規則在 shared/utils/keyword.ts、期間在 shared/utils/period.ts。

/** 網址上某個條件的值（沒有是空字串） */
export function useQueryFilters() {
  const route = useRoute()
  const str = (key: string): string => {
    const v = route.query[key]
    return typeof v === 'string' ? v : ''
  }

  /** 改幾個條件：其他條件留著；值是空的就從網址拿掉。drop 是這頁不要寫進網址的值（例如預約總覽的今天） */
  function go(patch: Record<string, string | undefined>, drop: Record<string, string> = {}) {
    const next: Record<string, string> = {}
    for (const [k, v] of Object.entries({ ...route.query, ...patch })) {
      if (typeof v === 'string' && v && drop[k] !== v) next[k] = v
    }
    return navigateTo({ query: next })
  }

  /** 關鍵字：打字時先放在這裡，按「搜尋」（或 Enter）才放進網址；網址換了（上一頁）跟著換 */
  const keyword = ref(str('q'))
  watch(() => route.query.q, () => { keyword.value = str('q') })

  return { route, str, go, keyword }
}
