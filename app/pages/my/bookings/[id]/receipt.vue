<script setup lang="ts">
// 付款收據（設計稿 docs/設計稿/收據.html）。可以列印；列印時頁首、頁尾和「列印」按鈕都不印。
// 資料來自預約明細的 API；還沒付款成功就沒有收據，當成沒有這一頁。
definePageMeta({ middleware: 'member' })

const id = Number(useRoute().params.id)
const { booking, error } = await useBooking(id)
// 麵包屑：這筆預約所在的列表（取消、退款了的在付／退款，12/07）
const listPage = useListPage(booking)
if (error.value || !booking.value?.receipt) throw createError({ statusCode: 404, statusMessage: '找不到這張收據', fatal: true })
useHead({ title: `付款收據 ${booking.value.receipt.receipt_no}` })

const items = computed(() => {
  const b = booking.value!
  const r = b.receipt!
  return [
    { label: '顧客姓名', value: r.customer_name },
    { label: '場地', value: b.venue.name },
    { label: '日期與時段', value: bookingSlotText(b) },
    { label: '付款方式', value: `${paymentTypeText(r.payment_type)}（綠界）` },
    { label: '付款時間', value: dateTimeText(r.paid_at) },
  ]
})

const print = () => window.print()
</script>

<template>
  <main v-if="booking?.receipt" class="mx-auto w-[min(760px,100%-32px)] pb-16">
    <PageHead
      class="print:hidden"
      title="付款收據"
      :crumbs="crumbsWith(listPage, { label: '預約明細', to: `/my/bookings/${booking.id}` }, { label: '付款收據' })"
    >
      <ActionButton kind="primary" @click="print">列印</ActionButton>
    </PageHead>

    <ReceiptPaper
      title="付款收據"
      number-label="收據編號"
      :number="booking.receipt.receipt_no"
      :items="items"
      total-label="金額"
      :amount="booking.amount"
      stamp="已付款"
      footer="本收據為本平台的付款證明，不是統一發票。"
    />

    <ReceiptBack :booking-id="booking.id" />
  </main>
</template>
