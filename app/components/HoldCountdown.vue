<script setup lang="ts">
// 保留倒數（04 第六章（四））：
// - 橫線長度＝剩餘時間 ÷ 15 分鐘，requestAnimationFrame 每一幀更新 scaleX，連續縮短
// - 「剩 N 分鐘」只在分鐘數變的時候改
// - 剩 3 分鐘以下變紅，1.6 秒淡入淡出「呼吸」
// - 減少動態：每分鐘跳一格、不呼吸
// 時間到了發出 expired，讓卡片先變回空閒，不用等下一次查詢。
import { usePreferredReducedMotion } from '@vueuse/core'

const props = withDefaults(defineProps<{ expiresAt: string, tone?: 'held' | 'mine' }>(), { tone: 'held' })
const emit = defineEmits<{ expired: [] }>()

const HOLD = 15 * 60e3
const URGENT = 3 * 60e3

const bar = ref<HTMLElement>()
const left = ref(Math.max(0, Date.parse(props.expiresAt) - Date.now()))
const mins = computed(() => Math.ceil(left.value / 60e3))
const urgent = computed(() => left.value <= URGENT)
const reduce = usePreferredReducedMotion()

let raf = 0
function frame() {
  left.value = Math.max(0, Date.parse(props.expiresAt) - Date.now())
  const ratio = reduce.value === 'reduce' ? (mins.value * 60e3) / HOLD : left.value / HOLD
  if (bar.value) bar.value.style.transform = `scaleX(${Math.min(1, ratio)})`
  if (left.value === 0) return emit('expired')
  raf = requestAnimationFrame(frame)
}
onMounted(() => { raf = requestAnimationFrame(frame) })
onBeforeUnmount(() => cancelAnimationFrame(raf))
</script>

<template>
  <p
    class="flex items-center gap-1.5 text-sm font-bold transition-colors duration-600"
    :class="[urgent ? 'urgent text-[#C9302C]' : tone === 'mine' ? 'text-primary' : 'text-[#8A5600]']"
  >
    <span class="h-1.5 w-[90px] flex-none overflow-hidden rounded-[3px] bg-current/20">
      <i ref="bar" class="breathe block h-full w-full origin-left rounded-[3px] bg-current will-change-transform" />
    </span>
    <span class="breathe">剩 {{ mins }} 分鐘</span>
  </p>
</template>

<style scoped>
.urgent .breathe { animation: breathe 1.6s ease-in-out infinite; }
@keyframes breathe { 0%, 100% { opacity: 1; } 50% { opacity: .4; } }
</style>
