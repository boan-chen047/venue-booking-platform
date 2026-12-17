<script setup lang="ts">
// 隱私權說明的內容。第一次登入頁和 /privacy 頁共用這一份，兩邊的文字才不會不一樣。
// 內容依 docs/02_需求與規格書.md「資料保存」與設計稿「第一次登入」。
const SECTIONS = [
  {
    title: '我們會蒐集哪些資料',
    body: 'LINE 帳號編號與名稱、你填的姓名和手機號碼、預約與付款紀錄。退款時填的銀行帳號只存在那一筆退款裡，畫面上只顯示遮罩後的帳號。',
  },
  {
    title: '用在哪裡',
    body: '確認預約身分、開立收據、聯絡預約相關事項、前一天的 LINE 提醒。不會提供給第三方行銷使用。',
  },
  {
    title: '保存多久',
    // 備份那句 12/10 需求方同意（E4 資料備份上線）
    body: '付款與退款收據依法保存 5 年；每天的預約、付款與退款紀錄會備份到本平台管理者的 Google 雲端硬碟，保存 5 年，備份檔裡的銀行帳號只有遮罩後的號碼，不含電話。其他資料在你刪除帳號滿 30 天後刪除。',
  },
  {
    title: '怎麼刪除',
    body: '在「個人資料」頁可以自己刪除帳號，30 天內再登入可以取消刪除。',
  },
]
</script>

<template>
  <div class="grid gap-2.5 text-[14px]">
    <template v-for="s in SECTIONS" :key="s.title">
      <h3 class="text-[14px] font-bold">{{ s.title }}</h3>
      <p>{{ s.body }}</p>
    </template>
  </div>
</template>
