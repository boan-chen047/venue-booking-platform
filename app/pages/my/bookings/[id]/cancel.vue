<script setup lang="ts">
// 取消預約與退款帳戶（設計稿 docs/設計稿/取消與退款.html、功能清單 C2、C3）。
// 同一頁依預約的狀態有四種用途：
//   待付款            → 取消預約（不用退款，不用填帳戶）
//   已付款            → 取消並退款（看可退金額、填退款帳戶）
//   待退款            → 填退款帳戶（錢收了但預約沒成立）
//   取消中且退款失敗  → 修改退款帳戶重新申請
// 這一版先有畫面和欄位檢查；送出要用的後端（POST /api/bookings/{id}/cancel、/refunds）還沒做，所以送出按鈕先不能按。
definePageMeta({ middleware: 'member' })

const id = Number(useRoute().params.id)
const { booking, error } = await useBooking(id)
if (error.value || !booking.value) throw createError({ statusCode: 404, statusMessage: '找不到這筆預約', fatal: true })

type Mode = 'pending' | 'paid' | 'refund' | 'retry' | 'none'
const mode = computed<Mode>(() => {
  const b = booking.value!
  if (b.status === 'pending' && b.can_cancel) return 'pending'
  if (b.status === 'paid' && b.can_cancel) return 'paid'
  if (b.status === 'refund_pending') return 'refund'
  if (b.status === 'cancelling' && b.refund?.status === 'failed') return 'retry'
  return 'none'
})

const TEXT: Record<Mode, { title: string, submit: string }> = {
  pending: { title: '取消預約', submit: '確認取消' },
  paid: { title: '取消並退款', submit: '確認取消並退款' },
  refund: { title: '填寫退款帳戶', submit: '送出退款帳戶' },
  retry: { title: '修改退款帳戶', submit: '重新申請退款' },
  none: { title: '取消預約', submit: '' },
}
const text = computed(() => TEXT[mode.value])
useHead({ title: () => text.value.title })

const needsAccount = computed(() => mode.value === 'paid' || mode.value === 'refund' || mode.value === 'retry')
const accountValid = ref(false)

/** 不能取消時，告訴顧客為什麼 */
const blockedReason = computed(() => {
  const b = booking.value!
  if (b.status === 'paid') return '開場前 15 分鐘內不能取消，這筆預約會照常保留。'
  if (b.status === 'cancelling') return '這筆預約正在退款中，退款成功後時段才會釋放，不用再操作。'
  if (b.status === 'payment_confirming') return '正在等綠界通知付款結果，確認之後才能取消。'
  return '這筆預約已經結束或已經取消，不用再取消。'
})

const refundNote = computed(() => (
  mode.value === 'paid' ? '開場前 15 分鐘以前取消，全額退款' : '已收到你的付款，全額退還'
))
</script>

<template>
  <main v-if="booking" class="mx-auto w-[min(760px,100%-32px)] pb-16">
    <PageHead
      :title="text.title"
      :description="`${booking.venue.name}・${bookingSlotText(booking)}`"
      :crumbs="[{ label: '我的預約', to: '/my/bookings' }, { label: '預約明細', to: `/my/bookings/${booking.id}` }, { label: text.title }]"
    />

    <div v-if="mode === 'none'" class="grid gap-5">
      <NoticeBox tone="warn">{{ blockedReason }}</NoticeBox>
      <div><ActionButton kind="ghost" class="w-[132px]" :to="`/my/bookings/${booking.id}`">回預約明細</ActionButton></div>
    </div>

    <div v-else class="grid gap-5">
      <ComingSoon>取消與退款還在製作中，現在可以先看畫面、試填欄位，但還不能送出。</ComingSoon>

      <!-- 待付款：沒有付錢，取消不用退款 -->
      <AppPanel v-if="mode === 'pending'" v-reveal class="reveal" body="white">
        <p>這筆預約還沒付款，取消後時段會馬上釋放給其他人。</p>
        <p class="mt-2 text-muted-foreground">自己取消待付款的預約不算未付款次數。</p>
      </AppPanel>

      <template v-else>
        <NoticeBox v-if="mode === 'retry'" tone="error">
          上一次退款沒有成功（{{ refundFailureText(booking.refund?.failure_reason ?? null) }}）。錢還在場館，時段也還保留著，修改帳戶後會重新退款。
        </NoticeBox>

        <div v-reveal class="reveal flex items-center justify-between gap-3 rounded-lg border-[1.5px] border-free-bd bg-free-bg/20 px-5 py-[18px]">
          <div>
            <p class="font-bold">可退金額</p>
            <p class="text-sm text-muted-foreground">{{ refundNote }}</p>
          </div>
          <p class="text-[44px] font-extrabold italic leading-none text-[#1B7A4F]">${{ booking.amount.toLocaleString('en-US') }}</p>
        </div>

        <AppPanel v-reveal title="退款帳戶" class="reveal">
          <BankAccountFields v-model:valid="accountValid" />
        </AppPanel>
      </template>

      <div v-reveal class="reveal flex flex-wrap justify-between gap-3">
        <ActionButton kind="ghost" :to="`/my/bookings/${booking.id}`">先不要</ActionButton>
        <!-- 後端還沒做：先固定不能按。做好後改成「欄位都對才能按」（needsAccount && !accountValid） -->
        <ActionButton kind="danger" size="lg" disabled :data-ready="!needsAccount || accountValid">{{ text.submit }}</ActionButton>
      </div>
    </div>
  </main>
</template>
