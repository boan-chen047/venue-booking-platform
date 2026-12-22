<script setup lang="ts">
// 設備的圖示（12/22，代號清單在 shared/utils/equipment.ts）。都是線條圖示、顏色跟著文字（currentColor），
// 場地詳細頁是藍色 30px，後台選單裡小一點。球拍、球網照設計稿 docs/設計稿/場地詳細.html 畫，其他用 Lucide。
import {
  Accessibility, AirVent, Armchair, Bike, BriefcaseMedical, Car, Cctv, CircleCheck, CupSoda, Dumbbell, Fan, GlassWater, Goal,
  Heater, Lightbulb, LockKeyhole, Mic, Monitor, Package, PlugZap, Presentation, Projector, Shirt, ShowerHead, Speaker, Tally5,
  Timer, Toilet, Volleyball, Wifi,
} from '@lucide/vue'
import type { Component } from 'vue'
import type { EquipmentIconKey } from '#shared/utils/equipment'

const props = withDefaults(defineProps<{ icon: EquipmentIconKey | string, strokeWidth?: number }>(), { strokeWidth: 1.8 })

const LUCIDE: Partial<Record<EquipmentIconKey, Component>> = {
  check: CircleCheck, aircon: AirVent, fan: Fan, heater: Heater, light: Lightbulb, ball: Volleyball, goal: Goal, fitness: Dumbbell,
  scoreboard: Tally5, timer: Timer, water: GlassWater, vending: CupSoda, shower: ShowerHead, toilet: Toilet, locker: LockKeyhole,
  changing: Shirt, rest: Armchair, parking: Car, bike: Bike, accessible: Accessibility, wifi: Wifi, outlet: PlugZap, speaker: Speaker,
  mic: Mic, projector: Projector, screen: Monitor, whiteboard: Presentation, cctv: Cctv, firstaid: BriefcaseMedical, rental: Package,
}
/** 設計稿上畫的（Lucide 沒有球拍、球網） */
const DRAWN: Record<string, string> = {
  racket: 'M4 20 13 11M13 11a5 5 0 1 0 7-7 5 5 0 0 0-7 7z',
  net: 'M3 20V6M21 20V6M3 9h18M3 13h18M3 17h18M8 9v8M13 9v8M18 9v8',
}
const lucide = computed(() => (props.icon in DRAWN ? null : LUCIDE[props.icon as EquipmentIconKey] ?? CircleCheck))
</script>

<template>
  <component :is="lucide" v-if="lucide" :stroke-width="strokeWidth" aria-hidden="true" />
  <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" :stroke-width="strokeWidth" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="DRAWN[icon]" />
  </svg>
</template>
