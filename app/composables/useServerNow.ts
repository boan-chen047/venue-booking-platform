// 照伺服器時間走的「現在」（毫秒），每秒更新（12/07 審查）。
// 付款入口截止（送出後 13 分鐘）、付款期限要跟後端同一個時鐘比：顧客的手機時間慢了會一直顯示「前往付款」、按下去被擋；
// 快了會提早拿掉付款入口。
// 做法：API 回傳 server_time。每次拿到新的 server_time，記下「那一刻的伺服器時間」和「那一刻的 performance.now()」當基準，
// 之後的現在 = 基準的伺服器時間 + 從那一刻起經過多久。只看經過多久，所以手機時鐘快、慢、中途被系統校正都不影響。
// 回應在路上的時間沒有算進去，算出來的只會比伺服器稍慢一點、不會快：按鈕晚一兩秒換掉，不會提早拿掉還能付的入口。
//
// 第一次畫面：伺服器算畫面、瀏覽器接手（hydration）都直接用同一個 server_time（useState 帶給瀏覽器），兩邊畫出來的一樣；
// 掛載後才開始走。站內換頁進來的不是接手，直接用這次讀到的 server_time，不會拿到上次留在 useState 的舊時間。
import { useIntervalFn } from '@vueuse/core'

export function useServerNow(serverTime: () => string | null | undefined, key: string) {
  const fromResponse = () => {
    const t = serverTime()
    return t ? Date.parse(t) : Date.now()
  }
  const firstPaint = import.meta.server || useNuxtApp().isHydrating
  const initial = useState(key, fromResponse)
  const now = ref(firstPaint ? initial.value : fromResponse())

  let base: { server: number, perf: number } | null = null
  function sync(t: string | null | undefined) {
    if (!t) return
    base = { server: Date.parse(t), perf: performance.now() }
    now.value = base.server
  }
  /** 這一刻的伺服器時間（毫秒）：倒數橫線每一幀要用，不等每秒更新；掛載前回傳第一次畫面用的時間 */
  function read() {
    return base ? base.server + (performance.now() - base.perf) : now.value
  }

  let mounted = false
  // 重新讀到新的 server_time 就重新對一次基準（卸載時 watch 自動停止）
  watch(serverTime, (t) => { if (mounted) sync(t) })
  onMounted(() => {
    mounted = true
    sync(serverTime())
  })
  useIntervalFn(() => { if (base) now.value = read() }, 1000)

  return { now: readonly(now), read }
}
