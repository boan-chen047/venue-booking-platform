<script setup lang="ts">
// 退款帳戶的兩個欄位：銀行、帳號（設計稿 docs/設計稿/取消與退款.html、功能清單 C3）。
//   銀行：打代號（012）或名稱（富邦）都找得到，從清單選一家
//   帳號：自動去掉空白和「-」，照這家銀行的位數檢查有沒有少碼
// 檢查結果用 v-model:valid 告訴外面的頁面，頁面再決定送出按鈕能不能按；
// 填好的內容用 v-model:account 給頁面送出（帳號是整理過、只剩數字的）。
// 銀行清單只用鍵盤也能選（審查報告 M6，11/26）：上下鍵移動、Enter 選定、Esc 收起，
// 照 WAI-ARIA 的 combobox 做法，用 aria-activedescendant 告訴讀螢幕軟體現在停在哪一家。
import type { Bank } from '#shared/types/booking'
import { accountLengths, lengthsText, maskAccount, normalizeAccount } from '#shared/utils/bankAccount'

const valid = defineModel<boolean>('valid', { default: false })
const value = defineModel<{ bank_code: string, account_no: string } | null>('account', { default: null })

// 銀行清單是公開資料，幾百筆，一次讀回來在瀏覽器篩選，打字時不用每個字都問後端
// 讀取中、讀不到、真的查無這家銀行分開說：讀不到時不能說「找不到這家銀行」，顧客會以為代號打錯（12/03 檢查 R5-06）。
// 讀不到時在輸入框下面放「重新讀取」（不放在下拉清單裡：只用鍵盤的人按 Tab 時清單就收起來了，會按不到），
// 已經打的字留著，讀完焦點回到銀行欄位；一樣要從清單選到銀行才能送出
const { data: banks, status: banksStatus, refresh: refetchBanks } = await useFetch<Bank[]>('/api/banks', { default: () => [] })
const retryButton = ref<HTMLButtonElement>()
async function reloadBanks() {
  await refetchBanks()
  if (banksStatus.value !== 'error') {
    document.getElementById('bank')?.focus()
    open.value = true
    return
  }
  // 又讀不到：讀取中按鈕會暫時拿掉，重新出現後把焦點放回去，只用鍵盤的人可以直接再按一次
  await nextTick()
  retryButton.value?.focus()
}

const keyword = ref('')
const bank = ref<Bank | null>(null)
const open = ref(false)
const typed = ref('') // 帳號欄位裡打的字（還沒整理）
const touched = ref(false)

const MAX_OPTIONS = 8
const options = computed(() => {
  const q = keyword.value.trim()
  if (!q || bank.value) return []
  return banks.value.filter(b => b.code.startsWith(q) || b.name.includes(q)).slice(0, MAX_OPTIONS)
})

function pick(b: Bank) {
  bank.value = b
  keyword.value = `${b.code} ${b.name}`
  open.value = false
}
// 選好之後又改字：要重新選
function onInput() {
  bank.value = null
  open.value = true
}

// 鍵盤停在清單的第幾項；清單內容變了就回到第一項
const active = ref(0)
watch(options, () => { active.value = 0 })
const listOpen = computed(() => open.value && options.value.length > 0)
const optionId = (b: Bank) => `bank-option-${b.code}`
const activeId = computed(() => (listOpen.value ? optionId(options.value[active.value]!) : undefined))

function onKeydown(e: KeyboardEvent) {
  const n = options.value.length
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!n) return
    e.preventDefault() // 不要讓游標跑到輸入框的開頭或結尾
    if (!open.value) open.value = true
    else active.value = (active.value + (e.key === 'ArrowDown' ? 1 : n - 1)) % n
  }
  else if (e.key === 'Enter' && listOpen.value) {
    e.preventDefault() // 不要送出表單
    pick(options.value[active.value]!)
  }
  else if (e.key === 'Escape' && listOpen.value) {
    e.preventDefault()
    open.value = false
  }
}

const digits = computed(() => normalizeAccount(typed.value))
const bankError = computed(() => {
  if (bank.value || !keyword.value.trim() || open.value) return ''
  if (banksStatus.value === 'error') return '讀不到銀行清單，請按「重新讀取」。'
  return '請從清單選一家銀行。'
})
const accountError = computed(() => {
  if (!touched.value || !typed.value.trim()) return ''
  if (!digits.value) return '帳號只能是數字。'
  if (!bank.value) return ''
  const lengths = accountLengths(bank.value)
  if (!lengths.includes(digits.value.length)) return `${bank.value.name}的帳號是 ${lengthsText(lengths)}，你填了 ${digits.value.length} 碼，請再確認一次。`
  return ''
})
const masked = computed(() => (digits.value && digits.value.length >= 10 ? maskAccount(digits.value) : '123＊＊＊＊＊＊45678'))

watchEffect(() => {
  valid.value = !!bank.value && !!digits.value && accountLengths(bank.value).includes(digits.value.length)
  value.value = valid.value ? { bank_code: bank.value!.code, account_no: digits.value! } : null
})
</script>

<template>
  <div class="grid gap-[18px]">
    <FormField label="銀行" for="bank" hint="可以打代號（例如 012）或銀行名稱（例如 富邦）。" :error="bankError">
      <div class="relative">
        <TextInput
          id="bank"
          v-model="keyword"
          role="combobox"
          autocomplete="off"
          aria-autocomplete="list"
          aria-controls="bank-options"
          :aria-expanded="listOpen"
          :aria-activedescendant="activeId"
          :invalid="!!bankError"
          placeholder="代號或名稱"
          @input="onInput"
          @keydown="onKeydown"
          @focus="open = true"
          @blur="open = false"
        />
        <!-- mousedown.prevent：點選項時輸入框不要先失去焦點，不然清單會先收起來、點不到。
             焦點一直留在輸入框，選項不能是按鈕（Tab 會跳走），用 aria-activedescendant 指出停在哪一項 -->
        <ul
          v-if="listOpen"
          id="bank-options"
          role="listbox"
          aria-label="銀行"
          class="absolute inset-x-0 top-[calc(100%+6px)] z-[5] grid gap-0.5 rounded-md border border-border bg-card p-1.5 shadow-panel"
          @mousedown.prevent
        >
          <li
            v-for="(b, i) in options"
            :id="optionId(b)"
            :key="b.code"
            role="option"
            :aria-selected="i === active"
            class="flex h-11 w-full cursor-pointer items-center gap-3 rounded-sm px-3 text-left"
            :class="i === active ? 'bg-accent' : 'hover:bg-accent'"
            @mousemove="active = i"
            @click="pick(b)"
          >
            <b class="w-10 text-[16px]">{{ b.code }}</b>{{ b.name }}
          </li>
        </ul>
        <p v-else-if="open && keyword.trim() && !bank && banksStatus !== 'error'" class="absolute inset-x-0 top-[calc(100%+6px)] z-[5] rounded-md border border-border bg-card px-4 py-3 text-[13px] text-muted-foreground shadow-panel">
          {{ banksStatus === 'pending' ? '銀行清單讀取中…' : '找不到這家銀行，請確認代號或名稱。' }}
        </p>
      </div>
      <p v-if="banksStatus === 'error'" class="mt-1 flex flex-wrap items-center text-[13px] text-muted-foreground">
        讀不到銀行清單。
        <button ref="retryButton" type="button" class="ml-1 inline-flex min-h-11 cursor-pointer items-center font-bold text-primary underline" @click="reloadBanks()">重新讀取</button>
      </p>
    </FormField>

    <FormField label="帳號" for="account" hint="空白和「-」會自動去掉，照存摺抄就可以。" :error="accountError">
      <TextInput id="account" v-model="typed" inputmode="numeric" autocomplete="off" :invalid="!!accountError" @blur="touched = true" />
    </FormField>

    <NoticeBox>
      之後畫面和收據上只顯示 <span class="font-bold tracking-wide">{{ masked }}</span>。這個帳號只用在這一筆退款。
    </NoticeBox>
  </div>
</template>
