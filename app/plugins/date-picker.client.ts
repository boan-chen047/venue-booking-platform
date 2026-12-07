// 日期欄位點哪裡都打開日曆（12/07 使用者回報）。
// 電腦版 Chrome、Edge 的 <input type="date"> 只有點右邊的日曆小圖示才會打開日曆，點日期文字只會選到年／月／日其中一格，
// 使用者會以為欄位壞了。這裡在整個網站監聽點擊：點到日期欄位就呼叫 showPicker() 打開日曆，所有頁面的日期欄位一次處理，
// 不用每個欄位各寫一次。
// - 停用、唯讀的欄位不打開
// - 不支援 showPicker() 的瀏覽器（舊版 Safari）照原本的行為；日曆已經開著時再呼叫會丟錯，直接忽略
// - 還是可以用鍵盤打日期：日曆打開後按 Esc 關掉，就能直接輸入
export default defineNuxtPlugin(() => {
  document.addEventListener('click', (e) => {
    const el = e.target
    if (!(el instanceof HTMLInputElement) || el.type !== 'date' || el.disabled || el.readOnly) return
    try {
      el.showPicker?.()
    }
    catch {
      // 日曆已經開著，或瀏覽器不允許這次打開：維持原本的行為
    }
  })
})
