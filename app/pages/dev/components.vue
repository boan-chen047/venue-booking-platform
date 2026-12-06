<script setup lang="ts">
// 元件展示頁：開發時檢查共用元件長得跟設計稿一樣。
import type { StatusCode } from '#shared/types/status'

// 只在開發模式（pnpm dev）看得到；正式環境當成沒有這一頁，回 404
if (!import.meta.dev) throw createError({ statusCode: 404, statusMessage: 'Page Not Found', fatal: true })

// 切換頁首的樣子：直接改畫面上的登入狀態，不會真的登入（重新整理就恢復）
const { auth, me } = useMe()
const toggleLogin = () => {
  auth.value = me.value
    ? { state: 'guest' }
    : { state: 'member', id: 1, name: '王小明', phone: '0912345678', role: 'customer', is_line_friend: false, suspended_reason: null, banned_until: null, ban_reason: null }
}

const slotStatuses: StatusCode[] = ['free', 'held', 'mine', 'booked', 'closed', 'outside']
const bookingStatuses: StatusCode[] = ['pending', 'payment_confirming', 'paid', 'cancelling', 'refund_pending', 'cancelled', 'expired', 'done']
const refundStatuses: StatusCode[] = ['processing', 'confirming', 'succeeded', 'failed']

const name = ref('王小明')
const phone = ref('0912-345-67')
const phoneError = computed(() => normalizePhone(phone.value) ? '' : '請輸入正確的手機號碼')
</script>

<template>
  <main class="mx-auto w-[min(1280px,100%-32px)] pb-20">
    <PageHead
      title="共用元件"
      description="照 docs/設計稿 做的共用元件；改元件時先在這頁確認，再到各頁看。"
      :crumbs="[{ label: '首頁', to: '/' }, { label: '開發用' }, { label: '共用元件' }]"
    >
      <ActionButton kind="ghost" size="lg" @click="toggleLogin">{{ me ? '切換成沒登入' : '切換成已登入' }}</ActionButton>
    </PageHead>

    <div class="grid gap-6">
      <AppPanel title="ActionButton 按鈕（寬高固定，只換文字）">
        <div class="flex flex-wrap gap-3">
          <ActionButton kind="book">預約</ActionButton>
          <ActionButton kind="primary">繼續付款</ActionButton>
          <ActionButton kind="ghost">查看收據</ActionButton>
          <ActionButton kind="danger">刪除帳號</ActionButton>
          <ActionButton kind="line">加入好友</ActionButton>
          <ActionButton kind="primary" disabled>不能按</ActionButton>
        </div>
        <div class="mt-4 grid max-w-sm gap-2.5">
          <ActionButton kind="danger" size="wide">取消並退款</ActionButton>
          <ActionButton kind="book" size="lg">送出並前往付款</ActionButton>
        </div>
      </AppPanel>

      <AppPanel title="StatusChip 狀態標籤（只傳狀態代碼）">
        <p class="mb-2 text-[13px] font-bold text-muted-foreground">場地時段</p>
        <div class="flex flex-wrap gap-2.5"><StatusChip v-for="s in slotStatuses" :key="s" :status="s" /></div>
        <p class="mt-5 mb-2 text-[13px] font-bold text-muted-foreground">預約（小尺寸）</p>
        <div class="flex flex-wrap gap-2"><StatusChip v-for="s in bookingStatuses" :key="s" :status="s" size="sm" /></div>
        <p class="mt-5 mb-2 text-[13px] font-bold text-muted-foreground">退款（小尺寸）</p>
        <div class="flex flex-wrap gap-2"><StatusChip v-for="s in refundStatuses" :key="s" :status="s" size="sm" /></div>
      </AppPanel>

      <div class="grid gap-6 lg:grid-cols-2">
        <AppPanel title="FormField＋TextInput">
          <div class="grid gap-4 sm:grid-cols-2">
            <FormField label="姓名" for="n" hint="會印在收據上，請填真實姓名。"><TextInput id="n" v-model="name" /></FormField>
            <FormField label="手機號碼" for="p" :error="phoneError" hint="只用來聯絡預約相關的事。">
              <TextInput id="p" v-model="phone" inputmode="tel" :invalid="!!phoneError" />
            </FormField>
          </div>
        </AppPanel>

        <AppPanel title="PriceTag、InfoList">
          <div class="flex items-end gap-8">
            <PriceTag :amount="300" />
            <PriceTag :amount="1500" unit="" size="lg" />
          </div>
          <div class="mt-5">
            <InfoList :items="[{ label: '場地', value: 'A 羽球場' }, { label: '時段', value: '11/10（二）18:00–20:00' }, { label: '金額', value: '$600' }]" />
          </div>
        </AppPanel>
      </div>

      <AppPanel title="NoticeBox 提示框" body="white">
        <div class="grid gap-3">
          <NoticeBox>畫面和收據只顯示遮罩後的帳號。</NoticeBox>
          <NoticeBox tone="warn">一次最多 3 小時，要打更久請送出後再預約下一段。</NoticeBox>
          <NoticeBox tone="error">退款沒有成功，錢還在場館。修改帳戶後會重新退款。</NoticeBox>
        </div>
      </AppPanel>
    </div>
  </main>
</template>
