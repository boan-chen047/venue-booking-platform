// https://nuxt.com/docs/api/configuration/nuxt-config
import tailwindcss from '@tailwindcss/vite'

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
        {
          rel: 'stylesheet',
          href: 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:ital,wght@0,600;0,700;1,700;1,800&family=Noto+Sans+TC:wght@400;500;700;900&display=swap',
        },
      ],
    },
  },
})
