<script setup lang="ts">
// 預約明細（設計稿 docs/設計稿/預約明細.html、功能清單 B3）。
// 這一版先有：狀態、場地與時段、付款期限與「前往付款」、付款收據。取消與退款之後再加。
definePageMeta({ middleware: 'member' })

const id = Number(useRoute().params.id)
const { booking, error, refresh } = await useBooking(id)
if (error.value || !booking.value) throw createError({ statusCode: 404, statusMessage: '找不到這筆預約', fatal: true })
useHead({ title: `預約明細｜${booking.value.venue.name}` })

const { paying, payError, goPay } = usePayment()

const info = computed(() => {
  const b = booking.value!
  return [
    { label: '場地', value: `${b.venue.name}（${b.venue.type}）` },
    { label: '時段', value: bookingSlotText(b) },
    { label: '金額', value: `$${b.amount.toLocaleString('en-US')}` },
    { label: '預約編號', value: String(b.id) },
    { label: '送出時間', value: dateTimeText(b.created_at) },
  ]
})
const receipt = computed(() => {
  const r = booking.value?.receipt
  return r
    ? [
        { label: '收據編號', value: r.receipt_no },
        { label: '顧客姓名', value: r.customer_name },
        { label: '付款方式', value: paymentTypeText(r.payment_type) },
        { label: '付款時間', value: dateTimeText(r.paid_at) },
      ]
    : null
})

/** 每種狀態給顧客的一句說明 */
const note = computed(() => {
  const b = booking.value!
  switch (b.status) {
    case 'pending': return b.can_pay ? null : '快到付款期限了，已經不能再進入付款頁。這筆預約到期後會自動失效，請重新預約。'
    case 'payment_confirming': return '正在等綠界通知付款結果，時段會繼續幫你保留，不用再付一次。'
    case 'expired': return '超過 15 分鐘沒有完成付款，這筆預約已經失效，時段已釋放。'
    case 'refund_pending': return '已收到你的付款，但預約沒有成立。這筆款項會全額退還，退款帳戶的填寫功能即將開放。'
    case 'cancelling': return '取消處理中，退款成功後時段才會釋放。'
    default: return null
  }
})
</script>

<template>
  <main v-if="booking" class="mx-auto w-[min(760px,100%-32px)] pb-16">
    <PageHead title="預約明細" :crumbs="[{ label: '首頁', to: '/' }, { label: '我的預約', to: '/my/bookings' }, { label: '預約明細' }]">
      <StatusChip :status="booking.status" />
    </PageHead>

    <div class="grid gap-5">
      <AppPanel v-reveal class="reveal" body="white">
        <InfoList :items="info" />

        <NoticeBox v-if="note" :tone="booking.status === 'expired' ? 'warn' : 'info'" class="mt-4">{{ note }}</NoticeBox>

        <!-- 待付款：倒數到付款期限，和前往付款的按鈕 -->
        <div v-if="booking.status === 'pending'" class="mt-4 border-t border-dashed border-border pt-4">
          <HoldCountdown :expires-at="booking.expires_at" tone="mine" @expired="refresh()" />
          <NoticeBox v-if="payError" tone="error" class="mt-3">{{ payError }}</NoticeBox>
          <ActionButton v-if="booking.can_pay" kind="book" size="wide" class="mt-4 h-[52px] text-[17px]" :disabled="paying" @click="goPay(booking.id)">
            {{ paying ? '前往付款中…' : '前往付款' }}
          </ActionButton>
        </div>
      </AppPanel>

      <AppPanel v-if="receipt" v-reveal title="付款收據" class="reveal" body="white">
        <InfoList :items="receipt" />
      </AppPanel>
    </div>
  </main>
</template>
