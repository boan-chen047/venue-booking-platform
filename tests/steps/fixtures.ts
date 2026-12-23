// 所有步驟定義共用的 Given／When／Then，和每個情境的「世界」（World）：
// 情境裡有誰、各自開著哪個瀏覽器、送出了哪些預約、最後一次操作的結果。
import { test as base, createBdd } from 'playwright-bdd'
import type { APIResponse, Browser, BrowserContext, BrowserContextOptions, Page, TestInfo } from '@playwright/test'
import { PEOPLE, cleanTestData, db, displayName, isPerson, seedTestData, type PersonName } from './support/db'
import { ECPAY_ORIGIN } from './support/ecpay'

/** 情境裡的一個人：自己的瀏覽器（Cookie 分開，所以小明和小華的登入互不影響） */
export interface Actor {
  name: PersonName
  context: BrowserContext
  page: Page
  /** 送去綠界的表單欄位，一次「前往付款」一筆 */
  checkouts: Record<string, string>[]
  /** 這個人送出的預約編號，依送出順序 */
  bookingIds: number[]
  /** 按「登入」時要求登入後回到哪一頁（/api/auth/line?redirect= 的值） */
  loginRedirects: string[]
}

/** 「繞過畫面直接送出」之類的 API 操作結果 */
export interface ApiResult { who: PersonName, status: number, body: Record<string, unknown> }

export class World {
  /** 情境裡的「今天」，由「今天是 ＿」設定，見 support/dates.ts */
  anchor = '2026-11-06'
  venues = new Map<string, number>()
  users = new Map<string, number>()
  actors = new Map<PersonName, Actor>()
  /** 我的預約列表上「這筆預約」是哪一筆（B3）：前一個步驟找到的那一筆 */
  item: import('@playwright/test').Locator | null = null
  /** 最近一個在畫面上操作的人：「卡片狀態是 ＿」這種沒寫主詞的步驟看他的畫面 */
  current?: Actor
  lastApi?: ApiResult
  /** 最近一次直接打開網址時，伺服器回的狀態碼（P1：顧客打開後台是 404） */
  lastStatus?: number
  /** 我們回給綠界的文字（1|OK…），依通知順序 */
  ecpayReplies: string[] = []
  /** 最近一次送出的通知，「又送來同一則」時重送 */
  lastNotification?: Record<string, string>
  /** 最近一個前往付款的人：「綠界送來通知」說的是他最近一次送去綠界的訂單 */
  lastPayer?: PersonName
  /** 最近一次付款排程，實際查了幾筆、其中幾筆沒有回應 */
  lastPaymentQuery?: { checked: number, noResponse: number }
  /** 瀏覽器導回時的文件起始時間，用來確認付款結果在同一份文件更新 */
  paymentResultTimeOrigin?: number
  /** 從綠界導回後，瀏覽器對這筆預約明細發出的請求 */
  paymentResultRequests?: { started: number, finished: number, failed: number, stop: () => void }
  /** 「同時送出」時每個人的結果 */
  together: { who: string, status: number, code?: string }[] = []
  /** 「禁約到期日沒有改變」要比對的：「被禁約了」那一刻的禁約到期時間 */
  bannedUntil?: string
  /** 情境開始時操作紀錄最大的編號：E3「操作紀錄最新一筆」「沒有新增任何一筆」只看這之後的 */
  auditBaseline = 0
  /** 「繞過畫面」做的後台動作（D1）：之後「王經理看到『＿』」看的是這個回應，不是畫面 */
  lastBypass?: { who: PersonName, status: number, code?: string }
  /** E3「有人直接改資料庫」改的那一筆和它原本的內容 */
  tampered?: { id: number, after: unknown }
  /** 這個情境真的上傳到 Storage 的照片網址（D1）：只有這些要檢查瀏覽器載入得出來，「假設」直接寫進資料庫的沒有檔案 */
  uploaded = new Set<string>()

  constructor(private browser: Browser, private options: BrowserContextOptions) {}

  get baseURL(): string {
    return this.options.baseURL ?? 'http://localhost:3100'
  }

  venueId(name: string): number {
    const id = this.venues.get(name)
    if (!id) throw new Error(`情境裡沒有場地「${name}」`)
    return id
  }

  userId(name: string): number {
    const id = this.users.get(name)
    if (!id) throw new Error(`「${name}」還沒有帳號`)
    return id
  }

  /** 這個人最近送出的那筆預約 */
  lastBooking(name: PersonName): number {
    const id = this.actors.get(name)?.bookingIds.at(-1)
    if (!id) throw new Error(`${name}還沒有送出預約`)
    return id
  }

  async actor(name: string): Promise<Actor> {
    if (!isPerson(name)) throw new Error(`情境裡沒有「${name}」這個人`)
    const found = this.actors.get(name)
    if (found) return found
    const context = await this.browser.newContext(this.options)
    const a: Actor = { name, context, page: await context.newPage(), checkouts: [], bookingIds: [], loginRedirects: [] }
    await stubOutsideServices(a)
    this.actors.set(name, a)
    return a
  }

  /** 這個人在畫面上操作：之後沒寫主詞的檢查看他的畫面 */
  async use(name: string): Promise<Page> {
    const a = await this.actor(name)
    this.current = a
    return a.page
  }

  get page(): Page {
    if (!this.current) throw new Error('還沒有人打開畫面')
    return this.current.page
  }

  /** 用開發用的登入入口登入（只跳過 LINE 的畫面，之後跟真的登入一樣，見 server/api/auth/dev-login.get.ts） */
  async login(name: string, redirect = '/'): Promise<void> {
    const a = await this.actor(name)
    const r = await a.context.request.get(`/api/auth/dev-login?line_user_id=${PEOPLE[a.name].lineUserId}&name=${encodeURIComponent(displayName(a.name))}&redirect=${encodeURIComponent(redirect)}`, { maxRedirects: 0 })
    if (r.status() !== 302) throw new Error(`${name}登入失敗：${r.status()}`)
  }

  async api(name: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, data?: unknown): Promise<ApiResult> {
    const a = await this.actor(name)
    const r: APIResponse = await a.context.request.fetch(url, { method, data, failOnStatusCode: false })
    const text = await r.text()
    let body: Record<string, unknown>
    try { body = JSON.parse(text) }
    catch { body = { text } }
    this.lastApi = { who: a.name, status: r.status(), body }
    return this.lastApi
  }

  /** 同一個人的另一台裝置（A2「同時在手機和電腦登入」）：另開一個瀏覽器、登入同一個帳號 */
  async otherDevice(name: string): Promise<BrowserContext> {
    if (!isPerson(name)) throw new Error(`情境裡沒有「${name}」這個人`)
    const context = await this.browser.newContext(this.options)
    this.extraContexts.push(context)
    const r = await context.request.get(`/api/auth/dev-login?line_user_id=${PEOPLE[name].lineUserId}&name=${encodeURIComponent(displayName(name))}&redirect=/`, { maxRedirects: 0 })
    if (r.status() !== 302) throw new Error(`${name}在另一台裝置登入失敗：${r.status()}`)
    return context
  }

  private extraContexts: BrowserContext[] = []

  async close(): Promise<void> {
    this.paymentResultRequests?.stop()
    for (const a of this.actors.values()) await a.context.close()
    for (const c of this.extraContexts) await c.close()
  }
}

/**
 * 外部服務的畫面換成測試替身（替身頁只在測試的瀏覽器裡，不會真的連過去）：
 *   Google 字型：回空的樣式檔，用系統字（12/23 Google 慢了 45 秒，讓不相干的情境逾時）
 *   LINE 登入頁：記下我們帶過去的資料，放一個「取消」照 LINE 的格式帶 error 回來
 *   綠界付款頁：記下表單欄位，顯示「綠界付款頁（測試替身）」
 */
async function stubOutsideServices(a: Actor): Promise<void> {
  // 我們的 /api/auth/line 用 302 轉去 LINE。Playwright 不會攔截轉址的下一站，所以在這裡先拿到轉址的目的地，
  // 改用一般的換頁過去，LINE 的替身才攔得到。Set-Cookie（state、nonce）照原樣交給瀏覽器
  await a.context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }))
  await a.context.route(url => url.pathname === '/api/auth/line', async (route) => {
    a.loginRedirects.push(new URL(route.request().url()).searchParams.get('redirect') ?? '/')
    const r = await route.fetch({ maxRedirects: 0 })
    const to = r.headers().location
    if (r.status() !== 302 || !to) return route.fulfill({ response: r })
    await route.fulfill({
      status: 200,
      headers: { ...r.headers(), 'content-type': 'text/html; charset=utf-8', location: '' },
      body: `<!doctype html><script>location.replace(${JSON.stringify(to)})</script>`,
    })
  })
  await a.context.route('https://access.line.me/**', async (route) => {
    const u = new URL(route.request().url())
    const cancel = `${u.searchParams.get('redirect_uri')}?error=access_denied&error_description=user+cancelled&state=${encodeURIComponent(u.searchParams.get('state') ?? '')}`
    await route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><meta charset="utf-8"><title>LINE Login</title><h1>LINE 登入（測試替身）</h1><a href="${cancel}">取消</a>`,
    })
  })
  await a.context.route(`${ECPAY_ORIGIN}/**`, async (route) => {
    const req = route.request()
    if (req.method() === 'POST') a.checkouts.push(Object.fromEntries(new URLSearchParams(req.postData() ?? '')))
    await route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><meta charset="utf-8"><title>ECPay</title><h1>綠界付款頁（測試替身）</h1>',
    })
  })
}

/** 每個人的瀏覽器照目前的專案（手機或電腦）開，跟 Playwright 預設的 page 一樣 */
function contextOptions(testInfo: TestInfo): BrowserContextOptions {
  const u = testInfo.project.use
  return {
    baseURL: u.baseURL, viewport: u.viewport, userAgent: u.userAgent, deviceScaleFactor: u.deviceScaleFactor,
    isMobile: u.isMobile, hasTouch: u.hasTouch, locale: u.locale, timezoneId: u.timezoneId,
  }
}

export const test = base.extend<{ world: World }>({
  world: async ({ browser }, use, testInfo) => {
    const w = new World(browser, contextOptions(testInfo))
    const seeded = await seedTestData()
    w.venues = seeded.venues
    w.users = seeded.users
    const last = await db.from('audit_logs').select('id').order('id', { ascending: false }).limit(1).maybeSingle()
    if (last.error) throw new Error(`查操作紀錄：${last.error.message}`)
    w.auditBaseline = last.data?.id ?? 0
    // 清掉上一個情境指定的綠界、銀行查詢結果，和假 LINE 收到的推播（測試替身，server/utils/testDoubles.ts）
    await fetch(`${w.baseURL}/api/dev/test-doubles`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reset: true }) })
    await use(w)
    await w.close()
    await cleanTestData()
  },
})

export const { Given, When, Then } = createBdd(test)
