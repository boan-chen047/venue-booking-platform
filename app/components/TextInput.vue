<script setup lang="ts">
// 輸入框：shadcn-vue 的 Input 套上設計稿的樣子（深灰外框、48px 高；輸入時藍框、錯誤時紅框）。
// 放在 FormField 裡面時，自動用 aria-describedby 連到欄位的說明或錯誤訊息。
import { Input } from '@/components/ui/input'

defineProps<{ invalid?: boolean }>()
const model = defineModel<string>()
const descId = inject(fieldDescKey, undefined)
</script>

<template>
  <Input
    v-model="model"
    :aria-invalid="invalid || undefined"
    :aria-describedby="descId"
    class="h-11 min-w-0 rounded-md border border-border bg-field px-3.5 text-base md:text-base shadow-none
           focus-visible:border-ring focus-visible:bg-card focus-visible:ring-4 focus-visible:ring-ring/20
           aria-invalid:border-destructive aria-invalid:ring-4 aria-invalid:ring-destructive/15"
  />
</template>
