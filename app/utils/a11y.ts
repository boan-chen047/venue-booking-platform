// 無障礙用的小工具：分頁籤的 id、表單欄位說明的連結、送出後把焦點移到第一個錯誤。
import type { InjectionKey, Ref } from 'vue'
import { nextTick } from 'vue'

/** 分頁籤的 id（SegmentTabs 產生，內容區的 aria-labelledby 指回它） */
export const tabId = (panelId: string, key: string) => `${panelId}-tab-${key}`

/**
 * FormField 把「說明或錯誤訊息」的 id 傳給裡面的輸入框（TextInput），
 * 輸入框用 aria-describedby 指過去：螢幕報讀軟體停在輸入框時，會連說明和錯誤一起念出來。
 */
export const fieldDescKey: InjectionKey<Readonly<Ref<string | undefined>>> = Symbol('field-desc')

/** 送出時有欄位填錯：等畫面把錯誤訊息畫出來，再把焦點移到第一個填錯的欄位 */
export async function focusFirstInvalid(root: HTMLElement | null | undefined) {
  await nextTick()
  root?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
}

/**
 * 後台按「查看」「修改」後，把內容那一塊捲到眼前並移動焦點。
 * 窄螢幕上內容排在列表下面，不捲過去看起來像沒反應（12/22 專案檢查）；左右並排的寬度（wide）本來就看得到，不動。
 * 那一塊要有 tabindex="-1" 才能接焦點
 */
export async function revealPanel(el: HTMLElement | null | undefined, wide: string) {
  await nextTick()
  if (!el || window.matchMedia(wide).matches) return
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.focus({ preventScroll: true })
  el.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' })
}
