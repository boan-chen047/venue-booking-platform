// 畫面上的共用操作。手機和電腦的版面不同（04 第六章（一）），差別都收在這裡，步驟定義不用管現在是哪一種。
import { expect, type Locator, type Page } from '@playwright/test'

export interface SlotChoice {
  date: string // 真的日期 YYYY-MM-DD
  hour: number
  hours: number
  type?: string
  capacity?: number
  availableOnly?: boolean
}

const pad = (h: number) => `${String(h).padStart(2, '0')}:00`
export { pad as hourText }

/** 首頁的選擇器：電腦版直接排一排；手機、平板要按「篩選」打開面板、改完按「套用」 */
export async function chooseSlot(page: Page, c: SlotChoice): Promise<void> {
  const sheetButton = page.getByRole('button', { name: '篩選', exact: true })
  const mobile = await sheetButton.isVisible()
  let scope: Locator
  if (mobile) {
    await sheetButton.click()
    scope = page.getByRole('dialog')
  }
  else {
    scope = page.locator('[aria-label="篩選場地"]')
  }
  // 日期 → 開始時間 → 時數：換日期可能改掉開始時間、換開始時間可能改掉時數（FilterFields.vue）
  await scope.getByLabel(/^日期/).selectOption(c.date)
  await scope.getByLabel('開始時間').selectOption(String(c.hour))
  await scope.getByLabel(/^時數/).selectOption(String(c.hours))
  await scope.getByLabel('場地類型').selectOption(c.type ?? '')
  await scope.getByLabel('可容納人數').selectOption(String(c.capacity ?? 0))
  await scope.getByLabel('只看空閒').setChecked(c.availableOnly ?? false)
  if (mobile) await scope.getByRole('button', { name: '套用' }).click()
}

/** 首頁上某個場地的卡片 */
export function card(page: Page, venue: string): Locator {
  return page.locator('article').filter({ has: page.getByRole('heading', { name: venue, exact: true }) })
}

/** 畫面上看得到的按鈕或連結。手機和電腦各有一份的（例如送出按鈕）只會有一個看得到 */
export function visibleAction(page: Page, name: string | RegExp): Locator {
  // exact：「預約」不要比對到頁首的「場地預約」
  const exact = typeof name === 'string'
  return page.getByRole('button', { name, exact }).or(page.getByRole('link', { name, exact })).filter({ visible: true }).first()
}

/** 選時段頁、場地詳細頁的時段格 */
export function slotButton(page: Page, hour: number): Locator {
  return page.getByRole('button', { name: new RegExp(`^${pad(hour)} `) }).filter({ visible: true }).first()
}

/** 打開頁面，等 Vue 接手（hydration）：伺服器先送來的畫面按鈕還沒有反應，太早按會沒作用 */
export async function open(page: Page, url: string): Promise<void> {
  await page.goto(url)
  await waitHydrated(page)
}

export async function waitHydrated(page: Page): Promise<void> {
  // Vue 開始掛載時會在根元素上留下 __vue_app__，但這時還沒接手完：頁面有 await（useFetch）的話，
  // 要等資料那一段也好了，Nuxt 才把 isHydrating 改成 false。太早按，勾選、輸入的內容會在接手時被蓋回去。
  await page.waitForFunction(() => {
    type NuxtRoot = { __vue_app__?: { config: { globalProperties: { $nuxt?: { isHydrating?: boolean } } } } }
    const nuxt = (document.querySelector('#__nuxt') as NuxtRoot | null)?.__vue_app__?.config.globalProperties.$nuxt
    return !!nuxt && nuxt.isHydrating === false
  })
}

export { expect }
