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
