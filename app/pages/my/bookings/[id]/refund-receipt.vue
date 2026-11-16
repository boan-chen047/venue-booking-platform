<script setup lang="ts">
// 退款收據（設計稿 docs/設計稿/收據.html 的「退款收據」）。轉帳成功才有；帳號只顯示遮罩後的。
// 退款的後端還沒做，所以現在還不會有任何一張；畫面和資料先接好。
definePageMeta({ middleware: 'member' })

const id = Number(useRoute().params.id)
const { booking, error } = await useBooking(id)
const refund = computed(() => booking.value?.refund)
if (error.value || !refund.value?.receipt_no || !refund.value.succeeded_at) {
  throw createError({ statusCode: 404, statusMessage: '找不到這張退款收據', fatal: true })
}
useHead({ title: `退款收據 ${refund.value.receipt_no}` })

const items = computed(() => {
  const b = booking.value!
  const f = refund.value!
  const r = b.receipt
  return [
    ...(r ? [{ label: '原付款收據', value: r.receipt_no }] : []),
    { label: '顧客姓名', value: f.customer_name },
    { label: '場地', value: b.venue.name },
    { label: '日期與時段', value: bookingSlotText(b) },
    ...(r ? [{ label: '原付款', value: `$${b.amount.toLocaleString('en-US')}・${paymentTypeText(r.payment_type)}・${dateTimeText(r.paid_at)}` }] : []),
    { label: '退回帳戶', value: `${f.bank_name} ${f.account_masked}` },
    { label: '退款時間', value: dateTimeText(f.succeeded_at!) },
  ]
})

const print = () => window.print()
</script>

<template>
  <main v-if="booking && refund?.receipt_no" class="mx-auto w-[min(760px,100%-32px)] pb-16">
    <PageHead
      class="print:hidden"
      title="退款收據"
      :crumbs="[{ label: '我的預約', to: '/my/bookings' }, { label: '預約明細', to: `/my/bookings/${booking.id}` }, { label: '退款收據' }]"
    >
      <ActionButton kind="primary" @click="print">列印</ActionButton>
    </PageHead>

    <ReceiptPaper
      title="退款收據"
      number-label="退款收據編號"
      :number="refund.receipt_no"
      :items="items"
      total-label="退款金額"
      :amount="refund.amount"
      stamp="已退款"
      footer="本收據為本平台的退款證明。"
    />
  </main>
</template>
