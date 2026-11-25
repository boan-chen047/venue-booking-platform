<script setup lang="ts">
// 退款帳戶的兩個欄位：銀行、帳號（設計稿 docs/設計稿/取消與退款.html、功能清單 C3）。
//   銀行：打代號（012）或名稱（富邦）都找得到，從清單選一家
//   帳號：自動去掉空白和「-」，照這家銀行的位數檢查有沒有少碼
// 檢查結果用 v-model:valid 告訴外面的頁面，頁面再決定送出按鈕能不能按；
// 填好的內容用 v-model:account 給頁面送出（帳號是整理過、只剩數字的）。
import type { Bank } from '#shared/types/booking'
import { accountLengths, lengthsText, maskAccount, normalizeAccount } from '#shared/utils/bankAccount'

const valid = defineModel<boolean>('valid', { default: false })
const value = defineModel<{ bank_code: string, account_no: string } | null>('account', { default: null })

// 銀行清單是公開資料，幾百筆，一次讀回來在瀏覽器篩選，打字時不用每個字都問後端
const { data: banks } = await useFetch<Bank[]>('/api/banks', { default: () => [] })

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

const digits = computed(() => normalizeAccount(typed.value))
const bankError = computed(() => {
  if (bank.value || !keyword.value.trim() || open.value) return ''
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
          aria-controls="bank-options"
          :aria-expanded="open && options.length > 0"
          :invalid="!!bankError"
          placeholder="代號或名稱"
          @input="onInput"
          @focus="open = true"
          @blur="open = false"
        />
        <!-- mousedown.prevent：點選項時輸入框不要先失去焦點，不然清單會先收起來、點不到 -->
        <ul
          v-if="open && options.length"
          id="bank-options"
          role="listbox"
          class="absolute inset-x-0 top-[calc(100%+6px)] z-[5] grid gap-0.5 rounded-md border border-border bg-card p-1.5 shadow-panel"
          @mousedown.prevent
        >
          <li v-for="b in options" :key="b.code" role="option" :aria-selected="false">
            <button type="button" class="flex h-11 w-full cursor-pointer items-center gap-3 rounded-sm px-3 text-left hover:bg-accent" @click="pick(b)">
              <b class="w-10 text-[17px]">{{ b.code }}</b>{{ b.name }}
            </button>
          </li>
        </ul>
        <p v-else-if="open && keyword.trim() && !bank" class="absolute inset-x-0 top-[calc(100%+6px)] z-[5] rounded-md border border-border bg-card px-4 py-3 text-sm text-muted-foreground shadow-panel">
          找不到這家銀行，請確認代號或名稱。
        </p>
      </div>
    </FormField>

    <FormField label="帳號" for="account" hint="空白和「-」會自動去掉，照存摺抄就可以。" :error="accountError">
      <TextInput id="account" v-model="typed" inputmode="numeric" autocomplete="off" :invalid="!!accountError" @blur="touched = true" />
    </FormField>

    <NoticeBox>
      帳號會加密保存，之後畫面和收據上只顯示 <span class="font-bold tracking-wide">{{ masked }}</span>。這個帳號只用在這一筆退款。
    </NoticeBox>
  </div>
</template>
