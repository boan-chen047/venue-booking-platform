<script setup lang="ts">
// 操作太頻繁被擋時，浮在畫面上方倒數還要等幾秒，時間到自己消失（app/plugins/rate-limit.client.ts）
import { useIntervalFn } from '@vueuse/core'

const until = useState<number>('rate-limited-until', () => 0)
const left = ref(0)
const tick = () => { left.value = Math.max(0, Math.ceil((until.value - Date.now()) / 1000)) }
const { pause, resume } = useIntervalFn(() => {
  tick()
  if (!left.value) pause()
}, 500, { immediate: false })
watch(until, () => {
  tick()
  if (left.value) resume()
})
</script>

<template>
  <div v-if="left" class="fixed inset-x-4 top-4 z-50 mx-auto w-fit max-w-[calc(100%-32px)] rounded-md bg-card shadow-panel" data-testid="rate-limit-notice">
    <NoticeBox tone="warn">
      <!-- 秒數每秒變，螢幕報讀軟體只念前面那句，不會一直重念 -->
      操作太頻繁，請稍等一下再試。<span aria-hidden="true">還要等 <b class="tabular-nums">{{ left }}</b> 秒。</span>
    </NoticeBox>
  </div>
</template>
