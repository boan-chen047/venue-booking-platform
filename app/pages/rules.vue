<script setup lang="ts">
// 使用規則與取消退款（頁尾的連結）。不用登入就能看。
// 內容照 docs/02_需求與規格書.md 的「營運預設值」與顧客的規則；數字用 shared/utils/slot.ts 的常數，規則改了這裡會跟著變。
import { CLOSE_HOUR, CUTOFF_MINUTES, DAYS_AHEAD, MAX_HOURS, OPEN_HOUR, formatHour } from '#shared/utils/slot'

useHead({ title: '使用規則與取消退款' })

const HOLD_MINUTES = 15 // 送出預約後保留時段、等付款的時間
const MAX_PENDING = 2 // 同時最多幾筆待付款
const UNPAID_LIMIT = 3 // 同一個月幾次沒付款會暫停預約
const CANCEL_LIMIT = 5 // 同一天自己取消幾筆待付款會暫停預約（C2 規則 7，11/26 決定；判斷在資料庫的 cancel_booking）
const CANCEL_BAN_DAYS = 3 // 取消太多次暫停預約幾天

const SECTIONS = [
  {
    title: '預約',
    items: [
      `開放時間依場地而定，每個場地的頁面上看得到（新場地預設每天 ${formatHour(OPEN_HOUR)}–${formatHour(CLOSE_HOUR)}）；一個時段 1 小時。`,
      `一次可以預約同一個場地連續 1～${MAX_HOURS} 小時。`,
      `可以預約今天起 ${DAYS_AHEAD} 天內的場次，每天 00:00 多開放一天。`,
      `開場前 ${CUTOFF_MINUTES} 分鐘截止預約。例如 10:00 的場次，9:45 以前可以預約。`,
      '預約要先用 LINE 登入；第一次登入要同意隱私權說明，並填姓名和手機號碼。',
    ],
  },
  {
    title: '付款',
    items: [
      `送出預約後，時段會幫你保留 ${HOLD_MINUTES} 分鐘，請在時間內完成線上付款。`,
      `超過 ${HOLD_MINUTES} 分鐘沒有付款，預約自動失效，時段會釋放給其他人。`,
      `同一個人同時最多 ${MAX_PENDING} 筆待付款的預約。`,
      '付款成功後會開付款收據，可以在預約明細查看和列印。收據是本平台的付款證明，不是統一發票。',
      '價格以送出預約當時為準，之後調整價格不影響已經送出的預約。',
    ],
  },
  {
    title: '取消與退款',
    items: [
      '待付款的預約隨時可以取消，不用退款，也不算未付款次數。',
      // 11/27 決定的文字（使用規則頁原本漏了這條）
      `同一天自己取消待付款的預約，第 ${CANCEL_LIMIT} 次會暫停預約 ${CANCEL_BAN_DAYS} 天。`,
      `已付款的預約，開場前 ${CUTOFF_MINUTES} 分鐘以前都可以取消，全額退款。`,
      `開場前 ${CUTOFF_MINUTES} 分鐘內不能取消。`,
      '預約多個小時的只能整筆取消，不能只取消其中一小時；要改時段請取消後重新預約。',
      '退款一律轉帳到你填的銀行帳戶。畫面和收據上只顯示遮罩後的帳號，而且只用在那一筆退款。',
      '轉帳成功後才算退款完成，並開退款收據；轉帳失敗時可以修改帳戶重新申請，這段期間時段會繼續保留。',
    ],
  },
  {
    title: '沒有付款的處理',
    items: [
      `預約後沒有在 ${HOLD_MINUTES} 分鐘內付款、被系統自動取消，算 1 次未付款。`,
      `同一個月累計 ${UNPAID_LIMIT} 次，會暫停預約 1 個月；已經付款的預約照常保留，期滿自動恢復。`,
      '未付款次數每個月 1 日歸零。',
      '設這條規則是為了避免時段被占著卻沒人用，讓其他人訂不到。',
    ],
  },
  {
    title: '提醒',
    items: [
      '加入 LINE 官方帳號好友後，每天 21:00 會提醒你隔天的場次。',
      '其他的狀態（付款結果、取消、退款進度）都在網站的「付／退款」查看；成立的預約在「我的預約」。',
    ],
  },
]
</script>

<template>
  <main class="mx-auto w-[min(760px,100%-32px)] pb-16">
    <PageHead
      title="使用規則與取消退款"
      description="預約、付款、取消和退款的規則都在這一頁。"
      :crumbs="[{ label: '首頁', to: '/' }, { label: '使用規則與取消退款' }]"
    />

    <div class="grid gap-5">
      <AppPanel v-for="s in SECTIONS" :key="s.title" v-reveal :title="s.title" class="reveal" body="white">
        <ul class="grid list-disc gap-2 pl-5 text-[14.5px] marker:text-brand">
          <li v-for="item in s.items" :key="item">{{ item }}</li>
        </ul>
      </AppPanel>

      <p class="text-[13.5px] text-muted-foreground">
        個人資料怎麼保存、怎麼刪除，請看<NuxtLink to="/privacy" class="font-bold text-primary hover:underline">隱私權說明</NuxtLink>。
      </p>
    </div>
  </main>
</template>
