<script setup lang="ts">
// 後台「一項一列」的清單編輯：場地設定的設備、注意事項共用（12/22 使用者要求，原本都是一大格文字、一行一項）。
// 一項一列：（有圖示的話）左邊按圖示挑、中間打文字、右邊刪除；下面「＋ 新增一項」。
// v-model 照舊是存進資料表的那段文字，一行一項，表單其他地方不用改：
//   icons 開著（設備）：格式在 shared/utils/equipment.ts，每行前面可以多記圖示代號
//   icons 關著（注意事項）：就是一行一項的文字
import { Plus } from '@lucide/vue'
import { EQUIPMENT_ICONS, equipmentIconLabel, parseEquipment, serializeEquipment, type EquipmentIconKey } from '#shared/utils/equipment'

const model = defineModel<string>({ required: true })
const props = withDefaults(defineProps<{
  id?: string
  /** 一項叫什麼，給報讀用：「設備第 1 項」「刪除注意事項「…」」 */
  noun: string
  /** 每一項可以挑圖示（設備） */
  icons?: boolean
  placeholder?: string
  /** 每一項最多幾字 */
  maxlength?: number
}>(), { maxlength: 50 })

interface Row { key: number, icon: EquipmentIconKey, text: string }
let nextKey = 0
function toRows(raw: string): Row[] {
  const items = props.icons
    ? parseEquipment(raw)
    : raw.split('\n').map(t => t.trim()).filter(Boolean).map(text => ({ icon: 'check' as const, text }))
  return items.map(i => ({ key: nextKey++, ...i }))
}
const serialize = (rows: Row[]) => (props.icons
  ? serializeEquipment(rows)
  : rows.map(r => r.text.trim()).filter(Boolean).join('\n'))
const rows = ref<Row[]>(toRows(model.value))

// 改了任何一列就寫回去；還沒打字的新列不寫（存的時候也會跳過空的）
watch(rows, (r) => { model.value = serialize(r) }, { deep: true })
// 換了一個場地（外面把整段文字換掉）才重新拆；自己寫回去的不用（不然剛新增的空白列會不見）
watch(model, (v) => { if (v !== serialize(rows.value)) rows.value = toRows(v) })

const inputs = ref<HTMLInputElement[]>([])
async function add() {
  rows.value.push({ key: nextKey++, icon: 'check', text: '' })
  await nextTick()
  inputs.value.at(-1)?.focus()
}
const remove = (key: number) => { rows.value = rows.value.filter(r => r.key !== key) }

// ── 挑圖示的小視窗：一次只開一個；點外面、按 Esc 關掉 ──
const picking = ref<number | null>(null)
function choose(row: Row, icon: EquipmentIconKey) {
  row.icon = icon
  picking.value = null
}
const root = ref<HTMLElement>()
function onDocClick(e: MouseEvent) {
  if (picking.value !== null && root.value && !root.value.contains(e.target as Node)) picking.value = null
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') picking.value = null
}
onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKey)
})
</script>

<template>
  <!-- 欄寬寫死成「最小 0」：不然輸入框會把整列撐寬，手機上「刪除」被切掉（12/22 專案檢查） -->
  <div ref="root" class="grid grid-cols-[minmax(0,1fr)] gap-2">
    <p v-if="!rows.length" class="text-[14px] text-muted-foreground">還沒有{{ noun }}。</p>
    <div v-for="(row, i) in rows" :key="row.key" class="relative flex items-center gap-2">
      <button
        v-if="icons"
        type="button"
        class="grid size-11 shrink-0 place-items-center rounded-md border border-border bg-field text-primary hover:bg-muted focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring"
        :aria-label="`第 ${i + 1} 項的圖示：${equipmentIconLabel(row.icon)}，按了換圖示`"
        :aria-expanded="picking === row.key"
        @click.stop="picking = picking === row.key ? null : row.key"
      >
        <EquipmentIcon :icon="row.icon" class="size-6" />
      </button>
      <input
        :id="i === 0 ? props.id : undefined"
        ref="inputs"
        v-model="row.text"
        class="tool-input min-w-0 flex-1"
        :aria-label="`${noun}第 ${i + 1} 項`"
        :maxlength="maxlength"
        :placeholder="placeholder"
      >
      <ActionButton kind="danger" size="sm" class="w-16" :aria-label="`刪除${noun}「${row.text || `第 ${i + 1} 項`}」`" @click="remove(row.key)">刪除</ActionButton>

      <!-- 圖示清單：照 shared/utils/equipment.ts 的順序 -->
      <div
        v-if="icons && picking === row.key"
        class="absolute top-12 left-0 z-20 grid w-[min(440px,calc(100vw-48px))] grid-cols-4 gap-1.5 rounded-lg border border-border bg-card p-2.5 shadow-panel sm:grid-cols-5"
        role="listbox"
        :aria-label="`第 ${i + 1} 項的圖示`"
      >
        <button
          v-for="opt in EQUIPMENT_ICONS"
          :key="opt.key"
          type="button"
          role="option"
          :aria-selected="row.icon === opt.key"
          :class="['grid justify-items-center gap-1 rounded-md px-1 py-2 text-[12px] font-semibold hover:bg-field', row.icon === opt.key ? 'bg-field text-primary ring-2 ring-primary' : 'text-foreground']"
          @click.stop="choose(row, opt.key)"
        >
          <EquipmentIcon :icon="opt.key" class="size-6 text-primary" />
          <span class="leading-tight">{{ opt.label }}</span>
        </button>
      </div>
    </div>
    <ActionButton kind="ghost" size="sm" class="w-[120px]" :aria-label="`新增一項${noun}`" @click="add">
      <Plus class="size-4" aria-hidden="true" />新增一項
    </ActionButton>
  </div>
</template>
