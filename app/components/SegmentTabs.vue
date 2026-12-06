<script setup lang="ts" generic="K extends string">
// 分頁籤（「我的預約」的兩區、後台報表的期間）：照 W3C 分頁籤的鍵盤操作。
//   左右方向鍵在分頁籤之間移動焦點，Home／End 跳到第一個、最後一個；
//   移動焦點不會切換，按 Enter 或空白鍵才切換（切換會換網址、重新查資料，不要方向鍵一按就查）。
//   Tab 鍵只會停在目前選的那一個，再按一次 Tab 就進到下面的內容。
// 對應的內容區要加 role="tabpanel"、id 用 panelId、aria-labelledby 用 tabId(panelId, 目前的分頁)。
const props = withDefaults(defineProps<{
  tabs: readonly { key: K, label: string }[]
  active: K | undefined
  label: string // 整組分頁籤的名稱，給螢幕報讀軟體念
  panelId: string
  tabClass?: string // 每個分頁籤的寬度
}>(), { tabClass: 'w-[132px]' })
const emit = defineEmits<{ select: [key: K] }>()

// Tab 鍵停在哪一個：用方向鍵移過去的那個；沒移過就是選中的那個；都沒有（資料還沒讀到）就是第一個。
// 跟著焦點走，用方向鍵移開後按 Tab 才會直接離開分頁籤列，不會先跳回選中的那個
const roving = ref<K | undefined>()
const focusable = (key: K, i: number) => {
  const at = roving.value ?? props.active
  return at === undefined ? i === 0 : at === key
}
// 焦點離開整組分頁籤：下次再進來，從選中的那個開始
function onFocusout(e: FocusEvent) {
  if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) roving.value = undefined
}

function onKeydown(e: KeyboardEvent, i: number) {
  // 有按 Alt、Ctrl、⌘ 的是瀏覽器的快速鍵（例如 Alt＋← 上一頁），不要攔
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
  const n = props.tabs.length
  // 按了哪個鍵 → 焦點要移到第幾個；其他鍵照瀏覽器原本的做法
  const targets: Record<string, number> = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }
  const to = targets[e.key]
  if (to === undefined) return
  e.preventDefault()
  // 分頁籤就是同一層的按鈕，照順序找第 to 個
  const buttons = (e.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLElement>('[role="tab"]')
  roving.value = props.tabs[to]?.key
  buttons?.[to]?.focus()
}
</script>

<template>
  <div class="inline-flex gap-1 rounded-md border border-border bg-field p-1" role="tablist" :aria-label="label" @focusout="onFocusout">
    <button
      v-for="(t, i) in tabs"
      :id="tabId(panelId, t.key)"
      :key="t.key"
      type="button"
      role="tab"
      :aria-selected="active === t.key"
      :aria-controls="panelId"
      :tabindex="focusable(t.key, i) ? 0 : -1"
      class="h-11 cursor-pointer rounded-sm font-semibold whitespace-nowrap transition-colors
             focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring"
      :class="[tabClass, active === t.key ? 'bg-primary text-primary-foreground shadow-soft' : 'text-muted-foreground hover:text-foreground']"
      @click="roving = t.key; emit('select', t.key)"
      @keydown="onKeydown($event, i)"
    >
      <slot :tab="t">{{ t.label }}</slot>
    </button>
  </div>
</template>
