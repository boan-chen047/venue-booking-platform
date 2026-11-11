// v-reveal：卡片捲到畫面裡才出現（04 第六章（四），參考 Apple 官網的產品卡片）。
// - 還沒捲到先不顯示；進入畫面 1.4 秒由下往上浮起、淡入
// - 同一批照「左到右、上到下」（也就是 DOM 順序）一張接一張，間隔 140 毫秒
// - 用 IntersectionObserver，不監聽捲動事件；開了「減少動態」直接顯示
// 樣式在 main.css 的 .reveal / .reveal.in。
const GAP = 140

export default defineNuxtPlugin((nuxtApp) => {
  let io: IntersectionObserver | undefined
  let nextAt = 0

  function observer() {
    io ??= new IntersectionObserver((entries) => {
      const coming = entries.filter(e => e.isIntersecting).map(e => e.target as HTMLElement)
        .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      for (const el of coming) {
        const t = performance.now()
        nextAt = Math.max(nextAt, t) // 排隊：每張比前一張晚 140ms
        el.style.setProperty('--reveal-delay', `${Math.round(nextAt - t)}ms`)
        nextAt += GAP
        el.classList.add('in')
        io!.unobserve(el)
      }
    }, { threshold: 0.2 })
    return io
  }

  nuxtApp.vueApp.directive<HTMLElement>('reveal', {
    // 元素自己要寫 class="reveal"（伺服器產生的 HTML 一開始就是隱藏的，不會先閃一下）；這裡只負責什麼時候加 .in
    getSSRProps: () => ({}),
    mounted(el) {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return el.classList.add('in')
      observer().observe(el)
    },
    beforeUnmount(el) { io?.unobserve(el) },
  })
})
