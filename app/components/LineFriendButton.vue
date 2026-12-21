<script setup lang="ts">
// 「加入好友」按鈕（04 第六章 LineFriendButton；第一次登入第 3 步、個人資料頁）。
// 連到 LINE 官方帳號的加好友網址，開在新分頁（手機會直接打開 LINE App），網站這頁留著，加完回來就能繼續。
// 加好友之後，LINE 會通知我們的後端（POST /api/webhooks/line），系統才記成好友。
import { lineFriendUrl } from '#shared/utils/lineFriend'

defineProps<{ class?: string }>()
const emit = defineEmits<{ opened: [] }>()

const url = lineFriendUrl(useRuntimeConfig().public.lineOfficialAccountId as string)
</script>

<template>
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
</template>
