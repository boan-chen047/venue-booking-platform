<script setup lang="ts">
// 預約明細（設計稿 docs/設計稿/預約明細.html、功能清單 B3）。
// 這一版有：狀態、場地與時段、付款期限與「前往付款」、付款收據、退款進度，以及連到收據、取消、退款帳戶各頁的入口。
// 送出第 13 分鐘起不能再進綠界：改放「取消並重新預約」（功能清單第 14 題，審查報告 L8）。
import { sessionEnd } from '#shared/utils/bookingSection'
import { ChevronLeft } from '@lucide/vue'

definePageMeta({ middleware: 'member' })

const id = Number(useRoute().params.id)

// 回上一頁：回到進來的那個列表（我的預約、付／退款，帶著原本的分區與篩選）；
// 只接受這兩個列表的網址，從首頁、收據或站外進來的，回這筆預約所在的列表（listPage）；兩邊都不列的回我的預約。
// 做成連結不做成按鈕：已完成的預約明細「沒有會改資料的按鈕」（B3 規則 6），回上一頁不改資料。
// vue-router 把上一頁的網址放在 history.state.back；伺服器那邊讀不到，瀏覽器接手後才換
const backFrom = ref<string | null>(null)
onMounted(() => {
  const back = (window.history.state as { back?: unknown } | null)?.back
  if (typeof back === 'string' && /^\/my\/(bookings|payments)(\?|$)/.test(back)) backFrom.value = back
})
const { booking: fetched, error, refresh } = await useBooking(id)
if (error.value || !fetched.value) throw createError({ statusCode: 404, statusMessage: '找不到這筆預約', fatal: true })
// 畫面用的資料：只在讀成功時換新。倒數到期、從綠界回來的重新讀取如果失敗，Nuxt 會把資料清掉，
// 整個明細就不見了；這裡保留上一份，上面提示「更新失敗」並給「重新讀取」（12/07 第 4 輪審查）
const booking = shallowRef(fetched.value)
watch(fetched, (v) => { if (v) booking.value = v })
useHead({ title: `預約明細｜${booking.value.venue.name}` })

// 從綠界按「上一頁」回來：重新查一次，付款期限、狀態才是最新的。
// 跟倒數到期一樣走 refresh()：同一時間只會有一個查詢，後發的會取消先發的，不會被比較舊的結果蓋掉
const { paying, payError, goPay } = usePayment({ onRestore: () => refresh() })

// 狀態標籤跟「我的預約」列表用同一個規則：已付款、場次結束了就顯示「已完成」。
// 停在這頁跨過場次結束時間也會跟著變（現在時間每 30 秒更新）。
// 只換標籤；下面的說明、按鈕照舊看原本的狀態（已付款），付款結果頁也照舊。
// 其他狀態（例如待付款過期變已失效）後端算好了，照後端回的顯示
const now = useClock()
// 付款入口截止（送出後 13 分鐘）照伺服器時間、每秒比一次：停在明細上跨過第 13 分鐘，「前往付款」當下換成「取消並重新預約」（12/07 審查）
const { now: serverNow, read: readServerNow } = useServerNow(() => booking.value?.server_time, 'booking-detail-now')
const canPayNow = computed(() => !!booking.value.can_pay && serverNow.value < Date.parse(booking.value.pay_before))
// 照伺服器時間已經過了付款期限、重新讀取還沒回來（或失敗了）：先不給「取消並重新預約」，免得點進去才知道已失效（12/07 第 4 輪審查）
// 倒數元件每一幀都在算、這裡每秒才更新：倒數一歸零（@expired）就先收起來，不等下一秒（12/07 第 5 輪審查）；讀到新資料再重新判斷
const countdownDone = ref(false)
watch(booking, () => { countdownDone.value = false })
const expiredByClock = computed(() => booking.value.status === 'pending' && (countdownDone.value || serverNow.value >= Date.parse(booking.value.expires_at)))
const shownStatus = computed(() => {
  const b = booking.value
  return b.status === 'paid' && sessionEnd(b).getTime() <= now.value.getTime() ? 'done' : b.status
})

// 這筆預約在哪個列表、哪一區（12/07）：麵包屑和「回上一頁」的預設用它（規則在 shared/utils/billing.ts 的 listPageOf）
const listPage = useListPage(booking)
const backTo = computed(() => backFrom.value ?? listPage.value?.to ?? '/my/bookings')

const info = computed(() => {
  const b = booking.value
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
  const b = booking.value
  switch (b.status) {
    case 'pending': if (expiredByClock.value) return '付款期限已過，正在更新…'
      return canPayNow.value ? null : '快到付款期限了，已經不能再進入付款頁。可以按「取消並重新預約」重訂同一段時間，不算未付款次數；不處理的話，到期後會自動失效、算 1 次未付款。'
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
    case 'cancelling': return cancellingText(b.refund?.reason)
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
  const b = booking.value
  if (b.status === 'refund_pending') return '填寫退款帳戶'
  if (b.status === 'cancelling' && b.refund?.status === 'failed') return '修改退款帳戶'
  if (b.status === 'paid' && b.can_cancel) return '取消預約'
  if (b.status === 'pending' && b.can_cancel && !expiredByClock.value) return canPayNow.value ? '取消預約' : '取消並重新預約'
  return null
})
</script>

<template>
  <main v-if="booking" class="mx-auto w-[min(760px,100%-32px)] pb-16">
    <PageHead title="預約明細" :crumbs="[{ label: '首頁', to: '/' }, ...crumbsWith(listPage, { label: '預約明細' })]">
      <StatusChip :status="shownStatus" />
    </PageHead>

    <div class="grid gap-5">
      <NoticeBox v-if="error" tone="error">
        更新失敗，下面是上一次讀到的資料。
        <button type="button" class="ml-2 inline-flex min-h-11 cursor-pointer items-center font-bold text-primary underline" @click="refresh()">重新讀取</button>
      </NoticeBox>
      <AppPanel v-reveal class="reveal" body="white">
        <InfoList :items="info" />

        <NoticeBox v-if="note" :tone="booking.status === 'expired' ? 'warn' : 'info'" class="mt-4">{{ note }}</NoticeBox>

        <!-- 待付款：倒數到付款期限，和前往付款的按鈕 -->
        <div v-if="booking.status === 'pending'" class="mt-4 border-t border-dashed border-border pt-4">
          <HoldCountdown :expires-at="booking.expires_at" :clock="readServerNow" tone="mine" @expired="countdownDone = true; refresh()" />
          <NoticeBox v-if="payError" tone="error" class="mt-3">{{ payError }}</NoticeBox>
          <ActionButton v-if="canPayNow" kind="book" size="wide" class="mt-4 h-[52px] text-[16px]" :disabled="paying" @click="goPay(booking.id)">
            {{ paying ? '前往付款中…' : '前往付款' }}
          </ActionButton>
        </div>
      </AppPanel>

      <AppPanel v-if="receipt" v-reveal title="付款收據" class="reveal" body="white">
        <template #actions>
          <NuxtLink :to="`/my/bookings/${booking.id}/receipt`" class="-my-1.5 inline-flex min-h-11 items-center font-bold text-primary hover:underline">查看與列印</NuxtLink>
        </template>
        <InfoList :items="receipt" />
      </AppPanel>

      <AppPanel v-if="refund && booking.refund" v-reveal title="退款" class="reveal" body="white">
        <template #actions><StatusChip :status="booking.refund.status" size="sm" /></template>
        <InfoList :items="refund" />
        <NoticeBox v-if="booking.refund.status === 'failed'" tone="error" class="mt-4">
          {{ refundFailureText(booking.refund.failure_reason) }}。{{ refundFailureNext(booking.refund.reason) }}
        </NoticeBox>
        <div class="mt-4 flex flex-wrap gap-x-5">
          <NuxtLink :to="`/my/bookings/${booking.id}/refund`" class="inline-flex min-h-11 items-center font-bold text-primary hover:underline">查看退款進度</NuxtLink>
          <NuxtLink v-if="booking.refund.receipt_no" :to="`/my/bookings/${booking.id}/refund-receipt`" class="inline-flex min-h-11 items-center font-bold text-primary hover:underline">退款收據</NuxtLink>
        </div>
      </AppPanel>

      <!-- 左邊回上一頁（12/07 使用者要求）；右邊是取消、填退款帳戶的入口，那些都在另一頁做 -->
      <div v-reveal class="reveal flex flex-wrap items-center justify-between gap-3">
        <ActionButton kind="ghost" class="w-[132px]" :to="backTo">
          <ChevronLeft class="size-5" aria-hidden="true" />回上一頁
        </ActionButton>
        <ActionButton
          v-if="action"
          :kind="action === '取消並重新預約' ? 'primary' : 'ghost'" class="w-[168px]"
          :to="action === '取消並重新預約' ? `/my/bookings/${booking.id}/cancel?rebook=1` : `/my/bookings/${booking.id}/cancel`"
        >
          {{ action }}
        </ActionButton>
      </div>
    </div>
  </main>
</template>
