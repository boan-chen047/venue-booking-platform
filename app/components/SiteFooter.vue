<script setup lang="ts">
// 頁尾（樣式照 Stitch 設計稿 12/06：深藍底、上緣一條主色粗線、三欄）。場館資訊之後改成從設定讀（電話、地址是暫填的）。
</script>

<template>
  <footer class="mt-12 border-t-4 border-primary bg-navy text-navy-foreground print:hidden">
    <div class="mx-auto grid w-[min(1280px,100%-32px)] gap-8 py-8 md:w-[min(1280px,100%-48px)] md:grid-cols-3">
      <div>
        <NuxtLink to="/" class="inline-flex min-h-11 items-center font-brand text-[20px] font-bold text-navy-foreground no-underline">場地預約平台</NuxtLink>
        <p class="mt-1 opacity-80">線上查空檔、預約、付款，前一天晚上 LINE 提醒你準時開打。</p>
      </div>
      <div>
        <h3 class="mb-1 font-sans text-[15px] font-semibold">場館資訊</h3>
        <ul class="grid gap-1 opacity-80">
          <li>開放時間依各場地而定</li>
          <li>電話 03-123-4567</li>
          <li>新竹市東區運動路 100 號</li>
        </ul>
      </div>
      <div>
        <h3 class="mb-1 font-sans text-[15px] font-semibold">規則與說明</h3>
        <!-- 手機上連結做成 44px 高好點；電腦版用滑鼠，恢復一般行距 -->
        <ul class="grid opacity-80 md:gap-1">
          <li><NuxtLink to="/rules" class="inline-flex min-h-11 items-center hover:underline md:min-h-0">使用規則與取消退款</NuxtLink></li>
          <li><NuxtLink to="/privacy" class="inline-flex min-h-11 items-center hover:underline md:min-h-0">隱私權說明</NuxtLink></li>
        </ul>
      </div>
    </div>
    <div class="mx-auto w-[min(1280px,100%-32px)] border-t border-white/10 pt-4 pb-5 text-[13px] opacity-70 md:w-[min(1280px,100%-48px)]">© 2026 場地預約平台</div>
  </footer>
</template>
