<script setup lang="ts">
// 欄位：標籤＋輸入框（slot）＋說明或錯誤訊息。從頂端排起，旁邊的欄位有沒有說明都會上下對齊。
// 說明或錯誤訊息有自己的 id，傳給裡面的 TextInput 用 aria-describedby 指過來：
// 用螢幕報讀軟體的人停在輸入框時，會連「10 碼數字」「請輸入正確的手機號碼」一起聽到。
const props = defineProps<{ label: string, for?: string, hint?: string, error?: string }>()

const uid = useId()
const descId = computed(() => (props.error || props.hint ? `${props.for ?? uid}-desc` : undefined))
provide(fieldDescKey, descId)
</script>

<template>
  <div class="grid min-w-0 content-start gap-1.5">
    <label :for="$props.for" class="text-[13px] font-semibold text-muted-foreground">{{ label }}</label>
    <slot />
    <p v-if="error" :id="descId" class="text-[12.5px] font-semibold text-destructive" role="alert">{{ error }}</p>
    <p v-else-if="hint" :id="descId" class="text-[12.5px] text-muted-foreground">{{ hint }}</p>
  </div>
</template>
