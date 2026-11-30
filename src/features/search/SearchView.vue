<template>
  <div class="search">
    <header class="search__head">
      <el-button text circle class="search__back" @click="router.push({ name: 'home' })">
        <el-icon><ArrowRight /></el-icon>
      </el-button>
      <div>
        <h1>جستجوی محلی</h1>
        <p class="search__sub">
          فقط پیام‌هایی که روی همین دستگاه رمزگشایی شده‌اند جستجو می‌شوند.
        </p>
      </div>
    </header>

    <div class="search__bar">
      <el-input
        v-model="store.query"
        size="large"
        clearable
        placeholder="جستجو در پیام‌ها… (فارسی، عربی و ارقام)"
        @keyup.enter="runNow"
      >
        <template #prefix><span aria-hidden="true">🔎</span></template>
      </el-input>
      <el-select v-model="store.roomId" placeholder="همه‌ی اتاق‌ها" clearable class="search__room">
        <el-option label="همه‌ی اتاق‌ها" value="" />
        <el-option v-for="room in rooms.rooms" :key="room.roomId" :label="room.name" :value="room.roomId" />
      </el-select>
      <el-button @click="clearAll">پاک کردن</el-button>
    </div>

    <el-alert
      v-if="store.indexError"
      type="warning"
      show-icon
      :closable="false"
      class="search__alert"
      :title="store.indexError"
    >
      <template #default>
        <el-button size="small" @click="retryInit">تلاش دوباره</el-button>
      </template>
    </el-alert>

    <el-alert
      v-if="store.error"
      type="error"
      show-icon
      :closable="false"
      :title="store.error"
      class="search__alert"
    />

    <div v-if="store.query.trim()" class="search__meta">
      <span v-if="store.loading">در حال جستجو…</span>
      <span v-else>
        {{ toFa(store.total) }} نتیجه در {{ toFa(store.tookMs) }} میلی‌ثانیه
      </span>
      <span v-if="store.stats" class="search__meta-index">
        ایندکس: {{ toFa(store.stats.messages) }} پیام
      </span>
    </div>

    <div v-if="!store.query.trim()" class="search__empty">
      <div class="search__empty-icon">⌨️</div>
      <p>عبارتی برای جستجو بنویسید.</p>
      <p class="search__empty-hint">
        برای مثال «می‌خواهم» با «مي خواهم» یکسان جستجو می‌شود؛ «ی/ي»، «ک/ك»، نیم‌فاصله و ارقام فارسی/عربی نرمال می‌شوند.
      </p>
    </div>

    <div v-else-if="!store.loading && !store.results.length" class="search__empty">
      <div class="search__empty-icon">🕳️</div>
      <p>نتیجه‌ای پیدا نشد.</p>
      <p class="search__empty-hint">
        ممکن است پیام رمزگشایی نشده باشد یا هنوز در ایندکس محلی نباشد. صفحه‌ی اتاق را باز کنید تا پیام‌های بیشتری ایندکس شوند.
      </p>
    </div>

    <div class="search__results">
      <button
        v-for="hit in store.results"
        :key="hit.eventId"
        type="button"
        class="hit"
        @click="openHit(hit)"
      >
        <div class="hit__head">
          <span class="hit__room">{{ roomName(hit.roomId) }}</span>
          <span class="hit__sender">{{ hit.senderName || hit.sender }}</span>
          <time class="hit__time">{{ formatDateTime(hit.ts) }}</time>
        </div>
        <div class="hit__snippet" dir="auto">
          <template v-for="(part, index) in parseHighlightedSnippet(hit.snippet)" :key="index">
            <mark v-if="part.marked">{{ part.text }}</mark>
            <span v-else>{{ part.text }}</span>
          </template>
        </div>
        <div v-if="hit.body.trim() !== hit.snippet.replace(/<mark>|<\/mark>/g, '').trim()" class="hit__body" dir="auto">
          {{ hit.body.length > 240 ? `${hit.body.slice(0, 240)}…` : hit.body }}
        </div>
      </button>
    </div>

    <div v-if="store.results.length < store.total" class="search__more">
      <el-button :loading="store.loadingMore" @click="store.loadMore">
        نتایج بیشتر
      </el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowRight } from '@element-plus/icons-vue'
import {
  formatDateTime,
  parseHighlightedSnippet,
  type SearchHit,
} from '../../services/matrix'
import { useRoomsStore } from '../../stores/rooms'
import { useSearchStore } from '../../stores/search'

const route = useRoute()
const router = useRouter()
const rooms = useRoomsStore()
const store = useSearchStore()
const debounceTimer = ref<ReturnType<typeof setTimeout> | null>(null)

function toFa(value: number): string {
  return new Intl.NumberFormat('fa-IR').format(value)
}

const roomNames = computed(() => new Map(rooms.rooms.map((room) => [room.roomId, room.name])))

function roomName(roomId: string): string {
  return roomNames.value.get(roomId) ?? roomId
}

function scheduleRun() {
  if (debounceTimer.value) clearTimeout(debounceTimer.value)
  debounceTimer.value = setTimeout(() => {
    store.run()
  }, 320)
}

function runNow() {
  if (debounceTimer.value) clearTimeout(debounceTimer.value)
  store.run()
}

function applyRouteQuery() {
  const query = typeof route.query.q === 'string' ? route.query.q : ''
  const room = typeof route.query.room === 'string' ? route.query.room : ''
  store.query = query
  store.roomId = room
  if (query.trim()) store.run()
}

onMounted(async () => {
  await rooms.load()
  await store.init()
  applyRouteQuery()
})

onUnmounted(() => {
  if (debounceTimer.value) clearTimeout(debounceTimer.value)
})

watch(
  () => store.query,
  (value, previous) => {
    if (value === previous) return
    if (!value.trim()) {
      store.results = []
      store.total = 0
      return
    }
    scheduleRun()
  },
)

watch(
  () => store.roomId,
  (value, previous) => {
    if (value === previous) return
    if (store.query.trim()) runNow()
  },
)

watch(
  () => route.query,
  () => applyRouteQuery(),
)

async function retryInit() {
  await store.init()
  if (store.query.trim()) runNow()
}

function openHit(hit: SearchHit) {
  router.push({ name: 'room', params: { roomId: hit.roomId }, query: { event: hit.eventId } })
}

function clearAll() {
  store.reset()
  router.replace({ name: 'search' })
}
</script>

<style scoped>
.search {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 24px clamp(16px, 4vw, 48px) 40px;
  background:
    radial-gradient(900px 500px at 50% 0%, rgb(36 74 60 / 8%), transparent 65%),
    var(--main-bg);
}
.search__head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.search__back {
  color: var(--gold);
  border: 1px solid rgb(198 167 106 / 22%);
}
.search__head h1 {
  margin: 0 0 4px;
  font-size: 22px;
  font-weight: 800;
}
.search__sub {
  margin: 0 0 16px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.9;
}
.search__bar {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
  max-width: 1000px;
}
.search__bar :deep(.el-input) {
  flex: 1;
  min-width: 220px;
}
.search__room {
  width: 190px;
}
.search__alert {
  margin-top: 12px;
  max-width: 1000px;
}
.search__meta {
  display: flex;
  gap: 14px;
  align-items: center;
  margin: 14px 0 8px;
  font-size: 11px;
  color: var(--el-text-color-secondary);
}
.search__meta-index {
  margin-inline-start: auto;
}
.search__empty {
  max-width: 640px;
  margin: 60px auto;
  text-align: center;
  color: var(--el-text-color-secondary);
  font-size: 13px;
  line-height: 2;
}
.search__empty-icon {
  font-size: 38px;
  margin-bottom: 8px;
}
.search__empty-hint {
  font-size: 11px;
  line-height: 2;
}
.search__results {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 1000px;
}
.hit {
  text-align: start;
  border: 1px solid var(--line);
  background: var(--graphite-2);
  border-radius: 14px;
  padding: 11px 15px;
  cursor: pointer;
  transition: border-color 0.15s, box-shadow 0.15s, background 0.15s;
}
.hit:hover {
  border-color: rgb(198 167 106 / 45%);
  background: var(--graphite);
  box-shadow: 0 8px 26px rgb(0 0 0 / 30%);
}
.hit__head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 11px;
  color: var(--muted);
}
.hit__room {
  font-weight: 700;
  color: var(--gold);
  max-width: 45%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hit__sender {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--silver);
}
.hit__time {
  margin-inline-start: auto;
  flex: 0 0 auto;
}
.hit__snippet {
  margin-top: 5px;
  font-size: 13px;
  line-height: 1.9;
  overflow-wrap: anywhere;
  color: var(--silver);
}
.hit__snippet mark {
  background: rgb(198 167 106 / 25%);
  color: var(--platinum);
  border-radius: 3px;
  padding: 0 2px;
}
.hit__body {
  margin-top: 4px;
  font-size: 11px;
  color: var(--muted);
  line-height: 1.8;
  overflow-wrap: anywhere;
}
.search__more {
  margin-top: 14px;
  max-width: 1000px;
  text-align: center;
}
</style>
