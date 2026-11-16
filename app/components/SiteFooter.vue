<script setup lang="ts">
// 頁尾：場館資訊之後改成從設定讀（電話、地址是暫填的）。
</script>

<template>
  <footer class="relative mt-10 print:hidden bg-[#1C2B40] text-[#B9C7DA]">
    <div class="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-brand-deep via-brand to-spark" />
    <div class="mx-auto grid w-[min(1200px,100%-32px)] gap-8 pt-11 pb-7 md:grid-cols-[1.4fr_1fr_1fr]">
      <div>
        <NuxtLink to="/" class="inline-flex h-11 items-center gap-2.5 text-[19px] font-black text-white no-underline"><AppLogo />場地預約</NuxtLink>
        <p class="mt-2.5 text-[14.5px]">線上查空檔、預約、付款，前一天晚上 LINE 提醒你。</p>
      </div>
      <div>
        <h3 class="mb-2.5 text-[15px] font-bold text-white">場館資訊</h3>
        <ul class="grid gap-2 text-[14.5px]">
          <li>開放時間 09:00–21:00</li>
          <li>電話 03-123-4567</li>
          <li>新竹市東區運動路 100 號</li>
        </ul>
      </div>
      <div>
        <h3 class="mb-2.5 text-[15px] font-bold text-white">說明</h3>
        <!-- 手機上連結做成 44px 高好點（行距由連結本身撐開）；電腦版用滑鼠，恢復跟左邊欄一樣的行距才對齊 -->
        <ul class="-mt-2.5 grid text-[14.5px] md:mt-0 md:gap-2">
          <li><NuxtLink to="/privacy" class="inline-flex min-h-11 items-center hover:text-white md:min-h-0">隱私權說明</NuxtLink></li>
          <li><NuxtLink to="/rules" class="inline-flex min-h-11 items-center hover:text-white md:min-h-0">使用規則與取消退款</NuxtLink></li>
        </ul>
      </div>
    </div>
    <div class="mx-auto w-[min(1200px,100%-32px)] border-t border-white/10 pt-4 pb-5.5 text-[13px] text-[#93A5BE]">© 2026 場地預約平台</div>
  </footer>
</template>
