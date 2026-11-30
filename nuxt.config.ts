// https://nuxt.com/docs/api/configuration/nuxt-config
import tailwindcss from '@tailwindcss/vite'

// 用品牌字（class font-brand）的固定文字：首頁主標（app/pages/index.vue）＋左上角站名（app/components/SiteHeader.vue）。
// 改這兩處的文字時，新字要加進來，不然那幾個字會變回系統字型、跟旁邊的字不一樣粗。
const BRAND_TEXT = '找個空場，今天就上場場地預約'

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
        // 數字字型（價格、時間）
        {
          rel: 'stylesheet',
          href: 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:ital,wght@0,600;0,700;1,700;1,800&display=swap',
        },
        // 品牌字：只下載 BRAND_TEXT 這幾個字的 Noto Sans TC 900（text= 是 Google Fonts 的「只切這些字」參數）。
        // 原本整套 Noto 4 個粗細要下載 12 個檔、788 KB，還擋住畫面；11/30 改成這樣（第 4 次討論方案 A）。
        // 要分開一條連結：text= 會套用到同一條連結的每個字型，跟 Barlow 寫在一起會把數字字型也切掉。
        {
          rel: 'stylesheet',
          href: `https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@900&text=${encodeURIComponent(BRAND_TEXT)}&display=swap`,
        },
      ],
    },
  },

  // 安全標頭（審查報告 M5，11/26）：
  //   X-Frame-Options、frame-ancestors：不讓別的網站用 iframe 把我們的頁面嵌進去，在上面蓋假按鈕騙人按「確認取消並退款」（點擊劫持）。
  //     兩個都設：舊瀏覽器只認 X-Frame-Options，新的看 CSP。
  //   Referrer-Policy：連到外部網站時只送網域，不送完整網址（網址裡有預約編號）。
  routeRules: {
    '/**': {
      headers: {
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': 'frame-ancestors \'none\'',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      },
    },
  },

  // Vercel 上的伺服器程式（API、伺服器端產生頁面）放在東京 hnd1，跟 Supabase（東京 ap-northeast-1）同一個地區。
  // 沒設定時 Vercel 預設美國東岸 iad1，每查一次資料庫都要橫跨太平洋，11/20 量到 /api/venues 每次約 1 秒。
  // 只在 Vercel 建置時生效（寫進 .vercel/output 的 .vc-config.json），本機開發不受影響。
  nitro: {
    vercel: {
      functions: { regions: ['hnd1'] },
    },
  },
})
