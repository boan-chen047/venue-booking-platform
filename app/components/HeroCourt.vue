<script setup lang="ts">
// 首頁主視覺的球場線：載入時一筆一筆畫出來，接著一顆羽球沿弧線飛過去。純裝飾，報讀軟體略過。
</script>

<template>
  <svg class="court" viewBox="0 0 680 340" aria-hidden="true">
    <g class="draw">
      <rect x="40" y="40" width="600" height="260" />
      <path d="M40 62H640M40 278H640M340 40V300M250 40V300M430 40V300M72 40V300M608 40V300M72 170H250M430 170H608" />
    </g>
    <path class="arc" d="M60 300 Q 330 -40 610 250" />
    <circle class="shuttle" r="7" opacity="0">
      <set attributeName="opacity" to="1" begin="1.6s" fill="freeze" />
      <animateMotion dur="1.4s" begin="1.6s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".3 .1 .3 1" path="M60 300 Q 330 -40 610 250" />
    </circle>
  </svg>
</template>

<style scoped>
.court { position: absolute; inset: -20px -40px auto auto; width: min(760px, 120%); opacity: .35; pointer-events: none; }
.draw > * { fill: none; stroke: #fff; stroke-width: 2.2; stroke-dasharray: 1600; stroke-dashoffset: 1600; animation: draw 2.2s cubic-bezier(.6,.1,.2,1) forwards; }
.arc { fill: none; stroke: var(--color-spark); stroke-width: 3; stroke-dasharray: 8 10; opacity: 0; animation: fadein .6s 1.6s forwards; }
.shuttle { fill: var(--color-spark); }
@keyframes draw { to { stroke-dashoffset: 0; } }
@keyframes fadein { to { opacity: 1; } }
@media (max-width: 767px) { .court { width: 150%; right: -45%; top: -10px; opacity: .45; } }
@media (prefers-reduced-motion: reduce) {
  .draw > * { stroke-dashoffset: 0; animation: none; }
  .arc { opacity: 1; animation: none; }
}
</style>
