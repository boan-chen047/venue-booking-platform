// 畫面用的「現在幾點」：每 30 秒更新一次，切回這個分頁時也馬上更新。
// 時段格的「已過截止」、可以選的時段、日期選單都跟著它算，
// 顧客停在頁面上跨過了預約截止時間，畫面會自己變成不能選，不用等送出才被後端擋下。
//
// 第一次畫面先用伺服器算畫面時的時間（useState 會把這個值帶給瀏覽器），瀏覽器接手後才換成自己的時間；
// 兩邊第一次畫出來的才會一樣（剛好跨過截止時間、或手機時間不準時，不會畫面閃一下、時段格數量對不上）。
// 站內換頁進來的不用等，直接用瀏覽器的時間。跟「我的預約」的倒數同一個做法。
import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'

export function useClock(intervalMs = 30_000) {
  const serverNow = useState('clock-server-now', () => Date.now())
  const firstPaint = import.meta.server || useNuxtApp().isHydrating
  const now = ref(new Date(firstPaint ? serverNow.value : Date.now()))
  const tick = () => { now.value = new Date() }
  onMounted(tick)
  useIntervalFn(tick, intervalMs)
  const visibility = useDocumentVisibility()
  watch(visibility, (v) => { if (v === 'visible') tick() })
  return now
}
