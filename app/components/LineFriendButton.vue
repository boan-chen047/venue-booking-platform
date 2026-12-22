<script setup lang="ts">
// 「加入好友」按鈕（04 第六章 LineFriendButton；第一次登入第 3 步、個人資料頁）。
// 連到 LINE 官方帳號的加好友網址，開在新分頁（手機會直接打開 LINE App），網站這頁留著，加完回來就能繼續。
// 加好友之後，LINE 會通知我們的後端（POST /api/webhooks/line），系統才記成好友。
// 電腦的瀏覽器不能直接加好友，LINE 會顯示 QR code：用滑鼠的裝置在按鈕下面多一行說明（12/22 使用者要求），手機看不到。
import { lineFriendUrl } from '#shared/utils/lineFriend'

defineProps<{ class?: string }>()
const emit = defineEmits<{ opened: [] }>()

const url = lineFriendUrl(useRuntimeConfig().public.lineOfficialAccountId as string)
</script>

<template>
  <div class="grid justify-items-end gap-1.5">
    <ActionButton
      kind="line"
      :to="url ?? undefined"
      :disabled="!url"
      :class="$props.class"
      target="_blank"
      rel="noopener"
      @click="emit('opened')"
    >
      加入好友
    </ActionButton>
    <p v-if="url" class="hidden text-right text-[13px] text-muted-foreground pointer-fine:block">電腦上會顯示 QR code，用手機 LINE 掃描加入</p>
  </div>
</template>
