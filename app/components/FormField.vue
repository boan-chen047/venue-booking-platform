<script setup lang="ts">
// 欄位：標籤＋輸入框（slot）＋說明或錯誤訊息。從頂端排起，旁邊的欄位有沒有說明都會上下對齊。
defineProps<{ label: string, for?: string, hint?: string, error?: string }>()
</script>

<template>
  <div class="grid min-w-0 content-start gap-1.5">
    <label :for="$props.for" class="text-sm font-bold">{{ label }}</label>
    <slot />
    <p v-if="error" class="text-[13.5px] font-bold text-[#B3261E]" role="alert">{{ error }}</p>
    <p v-else-if="hint" class="text-[13.5px] text-muted-foreground">{{ hint }}</p>
  </div>
</template>
