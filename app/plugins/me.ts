// 每次載入網頁時，先在伺服器端問好「現在是誰」，畫面一出來頁首就是對的（不會先閃一下「登入」再變成名字）。
// 結果存在 useState，會跟著網頁一起送到瀏覽器，所以瀏覽器端不用再問一次。
// 登入、登出都會整頁重新載入或直接更新狀態（useMe），不需要在換頁時重問。
export default defineNuxtPlugin(async () => {
  if (import.meta.server) await useMe().refresh()
})
