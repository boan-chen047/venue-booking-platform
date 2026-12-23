import { afterEach, describe, expect, it, vi } from 'vitest'

interface Config {
  routeRules: Record<string, { headers: Record<string, string> }>
  app: { head: { link: { rel: string }[], script: { innerHTML: string }[] } }
}

async function loadConfig(): Promise<Config> {
  vi.stubGlobal('defineNuxtConfig', (c: unknown) => c)
  return (await import('../../nuxt.config')).default as unknown as Config
}

describe('全站設定', () => {
  afterEach(() => vi.unstubAllGlobals())

  // 12/23 SIT 發現少了 X-Content-Type-Options
  it('每一個網址都帶這四個安全標頭', async () => {
    expect((await loadConfig()).routeRules['/**']!.headers).toEqual({
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': 'frame-ancestors \'none\'',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Content-Type-Options': 'nosniff',
    })
  })

  // 12/23 SIT 發現：直接寫 <link rel="stylesheet"> 會擋住整頁，Google 字型慢的時候顧客只看到空白
  it('字型不擋頁面顯示：用程式加進頁面，不直接寫 <link rel="stylesheet">', async () => {
    const { head } = (await loadConfig()).app
    expect(head.link.filter(l => l.rel === 'stylesheet')).toEqual([])
    expect(head.script[0]!.innerHTML).toContain('https://fonts.googleapis.com/css2?')
  })
})
