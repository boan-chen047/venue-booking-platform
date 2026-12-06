<script setup lang="ts">
// 後台・公告（設計稿 docs/設計稿/後台_公告.html、功能清單 D5）。
// 左邊是所有公告（顯示中、還沒開始、已結束），右邊是新增公告的表單。
// 這一版只能看列表：發布、修改、刪除的後端還沒做。表單可以先試填、看首頁跑馬燈的預覽，但不能送出。
import type { AdminAnnouncements } from '#shared/types/admin'
import { todayTaipei } from '#shared/utils/slot'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '公告｜後台' })

const { data } = await useFetch<AdminAnnouncements>('/api/admin/announcements')

type State = AdminAnnouncements['items'][number]['state']
const STATE: Record<State, [label: string, look: string]> = {
  showing: ['顯示中', 'bg-free-bg text-free-fg'],
  upcoming: ['還沒開始', 'bg-mine-bg text-mine-fg'],
  ended: ['已結束', 'bg-off-bg text-off-fg'],
}

/** 「11/08–11/10」 */
const day = (iso: string) => new Date(iso).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit' })

const title = ref('')
const startDate = ref(todayTaipei())
const endDate = ref('')
const MAX_TITLE = 30

/** 首頁跑馬燈會怎麼顯示：正在打的這一則，接上現在顯示中的 */
const preview = computed(() => [title.value.trim(), ...(data.value?.items ?? []).filter(a => a.state === 'showing').map(a => a.title)].filter(Boolean).join('　｜　'))
</script>

<template>
  <div>
    <PageHead title="公告" description="顯示在首頁的跑馬燈，依開始日由新到舊。" />

    <div v-if="data" class="grid items-start gap-6 xl:grid-cols-[1fr_420px]">
      <AppPanel title="公告列表">
        <p v-if="!data.items.length" class="text-muted-foreground">還沒有公告。</p>
        <ul class="grid gap-3">
          <li
            v-for="a in data.items"
            :key="a.id"
            :class="['grid grid-cols-[1fr_auto] items-start gap-3 rounded-lg border border-border bg-card px-[18px] py-4', a.state === 'ended' && 'opacity-60']"
          >
            <div class="min-w-0">
              <h3 class="text-[16px] font-bold">{{ a.title }}</h3>
              <p v-if="a.content" class="mt-0.5 text-[14px]">{{ a.content }}</p>
              <p class="mt-0.5 text-[13px] text-muted-foreground">顯示期間 {{ day(a.starts_at) }}–{{ day(a.ends_at) }}</p>
            </div>
            <span :class="['inline-flex h-7 w-24 items-center justify-center rounded-full text-[12px] font-bold', STATE[a.state][1]]">{{ STATE[a.state][0] }}</span>
          </li>
        </ul>
      </AppPanel>

      <AppPanel title="新增公告">
        <form class="grid gap-4" @submit.prevent>
          <ComingSoon>發布、修改和刪除公告還在製作中，現在可以先試填、看預覽。</ComingSoon>
          <FormField label="內容" for="ann-title" :hint="`跑馬燈一行顯示，建議 ${MAX_TITLE} 字以內。現在 ${title.trim().length} 字。`">
            <TextInput id="ann-title" v-model="title" />
          </FormField>
          <div class="grid gap-4 sm:grid-cols-2">
            <FormField label="開始日" for="ann-start"><input id="ann-start" v-model="startDate" class="tool-input w-full" type="date"></FormField>
            <FormField label="結束日（必填）" for="ann-end"><input id="ann-end" v-model="endDate" class="tool-input w-full" type="date" :min="startDate"></FormField>
          </div>
          <div class="grid gap-1.5">
            <p class="text-[13px] font-bold">首頁預覽</p>
            <div class="flex h-11 items-center gap-3 overflow-hidden rounded-md bg-navy px-3 whitespace-nowrap text-white">
              <span class="rounded-sm bg-volt px-2.5 py-0.5 text-[13px] font-semibold text-volt-foreground">場館快訊</span>
              <span class="truncate">{{ preview || '打了內容，這裡會顯示首頁看到的樣子' }}</span>
            </div>
          </div>
          <NoticeBox tone="warn">公告不會自動暫停開放，記得到「場地設定」設定暫停的時段。</NoticeBox>
          <div class="flex justify-end"><ActionButton kind="primary" type="submit" disabled>發布</ActionButton></div>
        </form>
      </AppPanel>
    </div>
  </div>
</template>
