<script setup lang="ts">
// 確認視窗：不能還原、或馬上影響顧客的動作（刪除帳號、提前解除禁約、停用場地…）先問一次。
// 用 reka-ui 的 Dialog：焦點鎖在視窗裡、Esc 關掉、螢幕報讀軟體會唸標題和說明。
// 內容放在預設插槽；按「確認」發出 confirm，由使用的頁面決定要做什麼、什麼時候關。
import { DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'

withDefaults(defineProps<{
  title: string
  confirmText: string
  /** 不做的那個按鈕；動作本身就叫「取消…」時換個說法，才分得清楚 */
  cancelText?: string
  /** 確認按鈕的樣式：刪除帳號用紅色 */
  danger?: boolean
  /** 送出中：按鈕不能按 */
  busy?: boolean
}>(), { cancelText: '取消', danger: false, busy: false })
const open = defineModel<boolean>('open', { required: true })
defineEmits<{ confirm: [] }>()
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-black/40" />
      <DialogContent
        class="fixed top-1/2 left-1/2 z-50 grid w-[min(480px,100%-32px)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-card p-6 shadow-lg focus:outline-none"
        data-testid="confirm-dialog"
      >
        <DialogTitle class="text-lg font-bold">{{ title }}</DialogTitle>
        <DialogDescription as="div" class="grid gap-2 text-[14.5px]">
          <slot />
        </DialogDescription>
        <div class="flex justify-end gap-2.5">
          <ActionButton kind="ghost" :disabled="busy" @click="open = false">{{ cancelText }}</ActionButton>
          <ActionButton :kind="danger ? 'danger' : 'primary'" :disabled="busy" @click="$emit('confirm')">{{ confirmText }}</ActionButton>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
