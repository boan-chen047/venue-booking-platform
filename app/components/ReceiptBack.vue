<script setup lang="ts">
// 收據頁下面的「回上一頁」（12/22 使用者要求）：回到點進來的預約明細或退款進度，其他情況回這筆預約的明細。
// 跟預約明細的「回上一頁」一樣做成連結；上一頁的網址只有瀏覽器知道，接手後才換（伺服器先給明細）。列印時不印。
import { ChevronLeft } from '@lucide/vue'
import { receiptBackTo } from '#shared/utils/billing'

const props = defineProps<{ bookingId: number }>()
const backTo = ref(receiptBackTo(null, props.bookingId))
onMounted(() => {
  backTo.value = receiptBackTo((window.history.state as { back?: unknown } | null)?.back, props.bookingId)
})
</script>

<template>
  <div class="mt-6 print:hidden">
    <ActionButton kind="ghost" class="w-[132px]" :to="backTo">
      <ChevronLeft class="size-5" aria-hidden="true" />回上一頁
    </ActionButton>
  </div>
</template>
