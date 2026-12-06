<script setup lang="ts">
// 預約明細（設計稿 docs/設計稿/預約明細.html、功能清單 B3）。
// 這一版有：狀態、場地與時段、付款期限與「前往付款」、付款收據、退款進度，以及連到收據、取消、退款帳戶各頁的入口。
// 送出第 13 分鐘起不能再進綠界：改放「取消並重新預約」（功能清單第 14 題，審查報告 L8）。
import { sessionEnd } from '#shared/utils/bookingSection'

definePageMeta({ middleware: 'member' })

const id = Number(useRoute().params.id)
const { booking, error, refresh } = await useBooking(id)
if (error.value || !booking.value) throw createError({ statusCode: 404, statusMessage: '找不到這筆預約', fatal: true })
useHead({ title: `預約明細｜${booking.value.venue.name}` })

// 從綠界按「上一頁」回來：重新查一次，付款期限、狀態才是最新的。
// 跟倒數到期一樣走 refresh()：同一時間只會有一個查詢，後發的會取消先發的，不會被比較舊的結果蓋掉
const { paying, payError, goPay } = usePayment({ onRestore: () => refresh() })

// 狀態標籤跟「我的預約」列表用同一個規則：已付款、場次結束了就顯示「已完成」。
// 停在這頁跨過場次結束時間也會跟著變（現在時間每 30 秒更新）。
// 只換標籤；下面的說明、按鈕照舊看原本的狀態（已付款），付款結果頁也照舊。
// 其他狀態（例如待付款過期變已失效）後端算好了，照後端回的顯示
const now = useClock()
const shownStatus = computed(() => {
  const b = booking.value!
  return b.status === 'paid' && sessionEnd(b).getTime() <= now.value.getTime() ? 'done' : b.status
})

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
    case 'pending': return b.can_pay ? null : '快到付款期限了，已經不能再進入付款頁。可以按「取消並重新預約」重訂同一段時間，不算未付款次數；不處理的話，到期後會自動失效、算 1 次未付款。'
    case 'payment_confirming': return '正在等綠界通知付款結果，時段會繼續幫你保留，不用再付一次。'
    // 只講確定的事（11/29 使用者同意）；付完款才被導回、還在向綠界確認的另外說明（狀態標籤照舊是「已失效」）
    case 'expired': return b.late_payment_checking
      ? '付款結果還在向綠界確認，請稍後重新整理查看。若確認已付款，且場次尚未開始、時段仍空著、沒有暫停開放、場地也還開放中，預約會成立；若已付款但預約未成立，會在這裡請你填寫退款帳戶，全額退款。'
      : '預約已逾時，時段已釋放。'
    case 'paid': {
      // 已經過了取消期限、場次還沒結束：說明為什麼沒有「取消預約」（結束了的就是已完成，不用說明）
      const ends = Date.parse(`${b.date}T00:00:00+08:00`) + (b.start_hour + b.hours) * 3600e3
      return !b.can_cancel && Date.now() < ends ? '開場前 15 分鐘內不能取消，這筆預約會照常保留。' : null
    }
    case 'refund_pending': return `已收到你的付款，但預約沒有成立：${lateReasonText(b.late_reason)}。這筆款項會全額退還，請填寫退款帳戶。`
    case 'cancelling': return '取消處理中，退款成功後時段才會釋放。'
    default: return null
  }
})

const refund = computed(() => {
  const f = booking.value?.refund
  return f
    ? [
        { label: '退款金額', value: `$${f.amount.toLocaleString('en-US')}` },
        { label: '退回帳戶', value: `${f.bank_name} ${f.account_masked}` },
        ...(f.receipt_no ? [{ label: '退款收據', value: f.receipt_no }] : []),
        ...(f.succeeded_at ? [{ label: '退款時間', value: dateTimeText(f.succeeded_at) }] : []),
      ]
    : null
})

/** 這筆預約現在可以做的事（連到取消與退款帳戶那一頁）；沒有就是 null。已完成、已取消、已失效的只能查看 */
const action = computed(() => {
  const b = booking.value!
  if (b.status === 'refund_pending') return '填寫退款帳戶'
  if (b.status === 'cancelling' && b.refund?.status === 'failed') return '修改退款帳戶'
  if (b.status === 'paid' && b.can_cancel) return '取消預約'
  if (b.status === 'pending' && b.can_cancel) return b.can_pay ? '取消預約' : '取消並重新預約'
  return null
})
</script>

<template>
  <main v-if="booking" class="mx-auto w-[min(760px,100%-32px)] pb-16">
    <PageHead title="預約明細" :crumbs="[{ label: '首頁', to: '/' }, { label: '我的預約', to: '/my/bookings' }, { label: '預約明細' }]">
      <StatusChip :status="shownStatus" />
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
        <template #actions>
          <NuxtLink :to="`/my/bookings/${booking.id}/receipt`" class="-my-1.5 inline-flex min-h-11 items-center font-bold text-[#0A5EB8] hover:underline">查看與列印</NuxtLink>
        </template>
        <InfoList :items="receipt" />
      </AppPanel>

      <AppPanel v-if="refund && booking.refund" v-reveal title="退款" class="reveal" body="white">
        <template #actions><StatusChip :status="booking.refund.status" size="sm" /></template>
        <InfoList :items="refund" />
        <NoticeBox v-if="booking.refund.status === 'failed'" tone="error" class="mt-4">
          {{ refundFailureText(booking.refund.failure_reason) }}。錢還在場館，時段也還保留著，修改帳戶後會重新退款。
        </NoticeBox>
        <div class="mt-4 flex flex-wrap gap-x-5">
          <NuxtLink :to="`/my/bookings/${booking.id}/refund`" class="inline-flex min-h-11 items-center font-bold text-[#0A5EB8] hover:underline">查看退款進度</NuxtLink>
          <NuxtLink v-if="booking.refund.receipt_no" :to="`/my/bookings/${booking.id}/refund-receipt`" class="inline-flex min-h-11 items-center font-bold text-[#0A5EB8] hover:underline">退款收據</NuxtLink>
        </div>
      </AppPanel>

      <!-- 取消、填退款帳戶都在另一頁做；這裡只放入口 -->
      <div v-if="action" v-reveal class="reveal flex justify-end">
        <ActionButton
          :kind="action === '取消並重新預約' ? 'primary' : 'ghost'" class="w-[168px]"
          :to="action === '取消並重新預約' ? `/my/bookings/${booking.id}/cancel?rebook=1` : `/my/bookings/${booking.id}/cancel`"
        >
          {{ action }}
        </ActionButton>
      </div>
    </div>
  </main>
</template>
