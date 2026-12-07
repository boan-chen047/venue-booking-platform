// 照片讀不到的備援（12/03 檢查 R2-10）用：伺服器畫好的 <img> 可能在瀏覽器接手（hydration）之前就已經載入失敗，
// 那時 @error 還沒綁上、不會觸發，所以接手時（元件掛載、function ref 第一次拿到元素）再檢查一次。
// complete＝已經有結果（成功或失敗）；naturalWidth 0＝沒有讀到圖。loading="lazy" 還沒開始讀的 complete 是 false，不會被當成壞掉
export function isBrokenImage(el: unknown): boolean {
  return typeof HTMLImageElement !== 'undefined' && el instanceof HTMLImageElement && el.complete && el.naturalWidth === 0 && !!el.getAttribute('src')
}
