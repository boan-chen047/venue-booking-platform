// https://nuxt.com/docs/api/configuration/nuxt-config
import tailwindcss from '@tailwindcss/vite'

// 字型照 Stitch 設計稿（12/06 改版，使用者決定「照那四張」）：
//   Mulish：標題、價格、大數字；Instrument Sans：內文、按鈕；Source Code Pro：時間、編號；
//   Noto Sans TC：中文（上面三種只有英數字，中文都落到這套）。
// Google Fonts 會把中文切成很多小檔、只下載畫面上用到的字；display=swap 先用系統字顯示、下載好再換。
const FONTS = 'https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600;700&family=Mulish:wght@700;800;900&family=Noto+Sans+TC:wght@400;500;700;900&family=Source+Code+Pro:wght@600&display=swap'

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },

  // 全站共用樣式：Tailwind v4（CSS-first，沒有 tailwind.config.ts）＋設計稿的配色
  css: ['~/assets/css/main.css'],
  vite: {
    plugins: [tailwindcss()],
  },

  // shadcn-nuxt：shadcn-vue 元件放在 app/components/ui，用的時候不用 import
  // @nuxt/eslint：程式碼檢查（pnpm lint），規則在 eslint.config.mjs
  modules: ['shadcn-nuxt', '@nuxt/eslint'],
  shadcn: {
    prefix: '',
    componentDir: './app/components/ui',
  },

  app: {
    head: {
      htmlAttrs: { lang: 'zh-Hant' },
      title: '場地預約',
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }],
      link: [
        { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
        { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
      ],
      // 字型的樣式檔用程式加進頁面，不直接寫 <link rel="stylesheet">：直接寫的話，瀏覽器要等它下載完才顯示頁面，
      // Google 那邊慢 45 秒，顧客就看著空白 45 秒（12/23 SIT 發現）。加進來的不會擋，先用系統字顯示。
      script: [
        { innerHTML: `(function(){var l=document.createElement('link');l.rel='stylesheet';l.href='${FONTS}';document.head.appendChild(l)})()` },
      ],
      noscript: [
        { innerHTML: `<link rel="stylesheet" href="${FONTS}">` },
      ],
    },
  },

  // 安全標頭（審查報告 M5，11/26）：
  //   X-Frame-Options、frame-ancestors：不讓別的網站用 iframe 把我們的頁面嵌進去，在上面蓋假按鈕騙人按「確認取消並退款」（點擊劫持）。
  //     兩個都設：舊瀏覽器只認 X-Frame-Options，新的看 CSP。
  //   Referrer-Policy：連到外部網站時只送網域，不送完整網址（網址裡有預約編號）。
  //   X-Content-Type-Options：瀏覽器照伺服器說的檔案類型處理，不要自己猜（12/23 SIT 補）。
  routeRules: {
    '/**': {
      headers: {
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': 'frame-ancestors \'none\'',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  },

  // Vercel 上的伺服器程式（API、伺服器端產生頁面）放在東京 hnd1，跟 Supabase（東京 ap-northeast-1）同一個地區。
  // 沒設定時 Vercel 預設美國東岸 iad1，每查一次資料庫都要橫跨太平洋，11/20 量到 /api/venues 每次約 1 秒。
  // 只在 Vercel 建置時生效（寫進 .vercel/output 的 .vc-config.json），本機開發不受影響。
  // LINE 官方帳號的 ID（@ 開頭，例如 @123abcde）：「加入好友」按鈕連到 https://line.me/R/ti/p/<ID>（A1，12/21）。
  // 不是機密，畫面上要用；值放在環境變數 NUXT_PUBLIC_LINE_OFFICIAL_ACCOUNT_ID，伺服器啟動時讀，改了不用重新建置。
  runtimeConfig: {
    public: { lineOfficialAccountId: '' },
  },

  nitro: {
    vercel: {
      functions: { regions: ['hnd1'] },
    },
  },
})
