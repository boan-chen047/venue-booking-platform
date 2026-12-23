// 後端說操作太頻繁（429）時，記下幾點可以再試，由 RateLimitNotice 顯示倒數（02「畫面顯示還要等幾秒」）。
// 整個網站的請求都經過這裡，各頁不用各寫一次。
// 包在瀏覽器的 fetch：useFetch 和 $fetch 是兩份不同的函式，但最後都會呼叫它。只看標頭，不讀內容，不影響原本的處理。
export default defineNuxtPlugin(() => {
  const until = useState<number>('rate-limited-until', () => 0)
  const original = window.fetch
  window.fetch = async (input, init) => {
    const response = await original.call(window, input, init)
    if (response.status === 429) {
      const { origin, pathname } = new URL(input instanceof Request ? input.url : input, window.location.href)
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
      // 送出預約的由選時段頁自己說明，不重複顯示；別的網站回的不算
      if (origin === window.location.origin && !(method === 'POST' && pathname === '/api/bookings')) {
        until.value = Date.now() + (Number(response.headers.get('retry-after')) || 60) * 1000
      }
    }
    return response
  }
})
