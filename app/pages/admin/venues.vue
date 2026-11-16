<script setup lang="ts">
// 後台・場地設定（設計稿 docs/設計稿/後台_場地設定.html、功能清單 D1）。
// 左邊是所有場地（含停用的），點一個在右邊看它的設定和之後的暫停開放。
// 這一版只能看：新增、修改、啟用停用、上傳照片、暫停開放的後端都還沒做，所以欄位是唯讀的、按鈕不能按。
import type { AdminVenues } from '#shared/types/admin'
import { formatHour, formatSlotDate } from '#shared/utils/slot'

definePageMeta({ layout: 'admin', middleware: 'admin' })
useHead({ title: '場地設定｜後台' })

const { data } = await useFetch<AdminVenues>('/api/admin/venues')

const route = useRoute()
// 看哪一個場地記在網址上（?id=3）；沒帶就看第一個
const current = computed(() => {
  const venues = data.value?.venues ?? []
  return venues.find(v => String(v.id) === route.query.id) ?? venues[0] ?? null
})
const closures = computed(() => (data.value?.closures ?? []).filter(c => c.venue_id === current.value?.id))

/** 設備在資料庫是一段文字，用頓號、逗號或換行分開 */
const equipment = computed(() => (current.value?.equipment ?? '').split(/[、,，\n]/).map(s => s.trim()).filter(Boolean))

const fields = computed(() => {
  const v = current.value
  return v
    ? [
        { label: '名稱', value: v.name },
        { label: '類型', value: v.type },
        { label: '價格（每小時）', value: money(v.price_per_hour) },
        { label: '可容納人數', value: `${v.capacity} 人` },
        { label: '開放時間', value: `${formatHour(v.open_hour)}–${formatHour(v.close_hour)}` },
      ]
    : []
})
</script>

<template>
  <div>
    <PageHead title="場地設定" description="場地的價格、開放時間、資訊，和暫停開放的時段。">
      <ActionButton kind="primary" class="w-[132px]" disabled>＋ 新增場地</ActionButton>
    </PageHead>

    <ComingSoon class="mb-5">現在可以查看所有場地的設定；新增、修改、啟用停用、上傳照片和暫停開放還在製作中。</ComingSoon>

    <div v-if="data" class="grid items-start gap-6 lg:grid-cols-[340px_1fr]">
      <AppPanel>
        <p v-if="!data.venues.length" class="text-muted-foreground">還沒有場地。</p>
        <ul class="grid gap-2" aria-label="場地列表">
          <li v-for="v in data.venues" :key="v.id">
            <NuxtLink
              :to="{ query: { id: v.id } }"
              :aria-current="v.id === current?.id ? 'true' : undefined"
              :class="['grid grid-cols-[64px_1fr_auto] items-center gap-3.5 rounded-[14px] border-[1.5px] border-transparent p-2.5 hover:bg-card aria-[current=true]:border-primary aria-[current=true]:bg-card', !v.is_active && 'opacity-60']"
            >
              <span class="relative block h-11 w-16 overflow-hidden rounded-[10px]"><VenueArt :type="v.type" :photo-url="v.photo_urls[0]" fill /></span>
              <span class="min-w-0">
                <b class="block truncate">{{ v.name }}</b>
                <small class="text-muted-foreground">{{ v.is_active ? `${money(v.price_per_hour)}／小時・${v.capacity} 人` : '已停用' }}</small>
              </span>
              <span :class="['rounded-full px-2.5 py-0.5 text-[13px] font-bold', v.is_active ? 'bg-free-bg text-free-fg' : 'bg-off-bg text-off-fg']">{{ v.is_active ? '啟用' : '停用' }}</span>
            </NuxtLink>
          </li>
        </ul>
      </AppPanel>

      <div v-if="current" class="grid gap-5">
        <AppPanel :title="current.name">
          <template #actions>
            <span :class="['rounded-full px-3 py-1 text-sm font-bold', current.is_active ? 'bg-free-bg text-free-fg' : 'bg-off-bg text-off-fg']">{{ current.is_active ? '啟用中' : '已停用' }}</span>
          </template>

          <div class="grid gap-4">
            <dl class="grid gap-4 sm:grid-cols-2">
              <div v-for="f in fields" :key="f.label">
                <dt class="text-sm font-bold text-muted-foreground">{{ f.label }}</dt>
                <dd class="mt-0.5 text-lg font-black">{{ f.value }}</dd>
              </div>
            </dl>

            <div>
              <p class="text-sm font-bold text-muted-foreground">設備</p>
              <ul v-if="equipment.length" class="mt-1.5 flex flex-wrap gap-2">
                <li v-for="e in equipment" :key="e" class="inline-flex h-[34px] items-center rounded-full border border-border bg-card px-3 text-sm font-bold">{{ e }}</li>
              </ul>
              <p v-else class="mt-0.5 text-muted-foreground">沒有填</p>
            </div>

            <div>
              <p class="text-sm font-bold text-muted-foreground">照片（最多 5 張）</p>
              <ul v-if="current.photo_urls.length" class="mt-1.5 grid grid-cols-3 gap-2.5 md:grid-cols-5">
                <li v-for="(url, i) in current.photo_urls" :key="url" class="relative aspect-[4/3] overflow-hidden rounded-md">
                  <img :src="url" :alt="`${current.name}照片 ${i + 1}`" class="size-full object-cover" loading="lazy">
                  <span v-if="i === 0" class="absolute top-1.5 left-1.5 rounded-[5px] bg-black/40 px-1.5 text-[11.5px] font-bold text-white">卡片照片</span>
                </li>
              </ul>
              <p v-else class="mt-0.5 text-muted-foreground">還沒有照片，首頁卡片顯示預設的圖。</p>
            </div>

            <div>
              <p class="text-sm font-bold text-muted-foreground">注意事項</p>
              <p class="mt-0.5 whitespace-pre-line">{{ current.notes || '沒有填' }}</p>
            </div>
          </div>
        </AppPanel>

        <AppPanel title="暫停開放" body="white" class="[&>div]:p-0">
          <template #actions><ActionButton kind="ghost" class="w-[132px]" disabled>＋ 新增時段</ActionButton></template>
          <p v-if="!closures.length" class="p-[22px] text-muted-foreground">今天以後沒有暫停開放的時段。</p>
          <div v-else class="overflow-x-auto">
            <table class="data-table">
              <thead><tr><th>日期</th><th>時段</th><th>原因</th></tr></thead>
              <tbody>
                <tr v-for="c in closures" :key="c.id">
                  <td>{{ formatSlotDate(c.date) }}</td>
                  <td>{{ c.start_hour <= current.open_hour && c.end_hour >= current.close_hour ? '全天' : `${formatHour(c.start_hour)}–${formatHour(c.end_hour)}` }}</td>
                  <td>{{ c.reason }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </AppPanel>
      </div>
    </div>
  </div>
</template>
