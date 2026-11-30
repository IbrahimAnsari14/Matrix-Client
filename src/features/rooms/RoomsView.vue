<template>
  <aside class="sidebar">
    <header class="sidebar__head">
      <div class="sidebar__brand">
        <div class="sidebar__logo">M</div>
        <div class="sidebar__brand-text">
          <div class="sidebar__title">Matrix Desktop</div>
          <div class="sidebar__subtitle">{{ homeserverLabel }}</div>
        </div>
      </div>

      <el-popover placement="bottom-end" :width="270" trigger="click" popper-class="profile-popover">
        <template #reference>
          <button id="tour-profile" class="sidebar__user" type="button" :title="session.userId || ''">
            <MxcAvatar :mxc="session.avatarMxc" :name="displayName" :size="34" />
          </button>
        </template>
        <div class="profile">
          <div class="profile__head">
            <MxcAvatar :mxc="session.avatarMxc" :name="displayName" :size="48" />
            <div class="profile__identity">
              <strong>{{ displayName }}</strong>
              <span dir="ltr">{{ session.userId }}</span>
            </div>
          </div>
          <el-divider />
          <button class="profile__action" type="button" @click="startTour">
            <el-icon><QuestionFilled /></el-icon>
            <span>راهنمای سریع</span>
          </button>
          <button class="profile__action" type="button" @click="goSettings">
            <el-icon><Setting /></el-icon>
            <span>تنظیمات عمومی</span>
            <el-icon class="profile__arrow"><ArrowLeft /></el-icon>
          </button>
          <button class="profile__action" type="button" @click="goSecurity">
            <el-icon><Key /></el-icon>
            <span>امنیت و رمزنگاری</span>
            <el-icon class="profile__arrow"><ArrowLeft /></el-icon>
          </button>
          <button class="profile__action profile__action--danger" type="button" @click="doLogout(true)">
            <el-icon><SwitchButton /></el-icon>
            <span>خروج از حساب</span>
          </button>
        </div>
      </el-popover>
    </header>

    <div class="sidebar__actions">
      <el-button type="primary" class="sidebar__new" @click="openCreate">
        <el-icon><Plus /></el-icon>
        گفتگوی جدید
      </el-button>
      <el-tooltip content="ورود به اتاق با شناسه یا نام مستعار" placement="bottom">
        <el-button :icon="Link" aria-label="ورود به اتاق" @click="openJoin" />
      </el-tooltip>
    </div>

    <div id="tour-search" class="sidebar__search">
      <el-input
        v-model="quickSearch"
        clearable
        placeholder="جستجو در پیام‌ها…"
        @keyup.enter="goSearch"
      >
        <template #prefix>
          <el-icon class="sidebar__search-icon"><Search /></el-icon>
        </template>
      </el-input>
    </div>

    <div class="sidebar__filters">
      <el-segmented
        :model-value="store.filter"
        :options="filterOptions"
        size="small"
        block
        @update:model-value="onFilterChange"
      />
    </div>

    <el-alert
      v-if="store.error"
      class="sidebar__alert"
      type="error"
      :title="store.error"
      show-icon
      :closable="false"
    />

    <el-scrollbar class="sidebar__scroll">
      <div id="tour-rooms" class="sidebar__list">
        <el-skeleton v-if="store.loading && !store.rooms.length" :rows="6" animated class="sidebar__skeleton" />

        <div v-else-if="!store.filteredRooms.length" class="sidebar__empty">
          <el-icon class="sidebar__empty-icon"><ChatDotRound /></el-icon>
          <p v-if="store.filter === 'invites'">دعوت‌نامه‌ای وجود ندارد.</p>
          <p v-else-if="store.filter === 'unread'">همه‌ی پیام‌ها خوانده شده‌اند.</p>
          <p v-else>هنوز گفتگویی ندارید. یک گفتگوی جدید بسازید.</p>
        </div>

        <div
          v-for="room in store.filteredRooms"
          :key="room.roomId"
          class="room"
          role="button"
          tabindex="0"
          :class="{
            'room--active': route.params.roomId === room.roomId,
            'room--invite': room.isInvite,
            'room--unread': room.unread > 0,
          }"
          @click="openRoom(room.roomId)"
          @keydown.enter="openRoom(room.roomId)"
          @keydown.space.prevent="openRoom(room.roomId)"
        >
          <MxcAvatar :mxc="room.avatarMxc" :name="room.name" :size="46" />
          <div class="room__body">
            <div class="room__top">
              <span class="room__name">{{ room.name }}</span>
              <span v-if="room.lastTs" class="room__time">{{ formatTime(room.lastTs) }}</span>
            </div>
            <div class="room__preview">
              <span v-if="room.isInvite" class="room__invite-label">دعوت به پیوستن</span>
              <template v-else>
                <el-icon v-if="room.encrypted" class="room__lock"><Lock /></el-icon>
                <span class="room__last">{{ room.lastMessage || 'بدون پیام' }}</span>
              </template>
            </div>
            <div v-if="room.isInvite" class="room__invite-actions" @click.stop>
              <el-button
                size="small"
                type="primary"
                :loading="store.busyRoom === room.roomId"
                @click="acceptInvite(room.roomId)"
              >
                پذیرفتن
              </el-button>
              <el-button
                size="small"
                :loading="store.busyRoom === room.roomId"
                @click="declineInvite(room.roomId)"
              >
                رد
              </el-button>
            </div>
            <div v-else class="room__badges">
              <span v-if="room.highlight" class="room__badge room__badge--mention">
                {{ toFa(room.highlight) }}
              </span>
              <span v-else-if="room.unread" class="room__badge">{{ toFa(room.unread) }}</span>
            </div>
          </div>
          <el-dropdown
            v-if="!room.isInvite"
            trigger="click"
            class="room__menu"
            @click.stop
            @command="(command: string) => onRoomCommand(command, room.roomId)"
          >
            <button type="button" class="room__menu-btn" aria-label="عملیات گفتگو" title="عملیات گفتگو" @click.stop>
              <el-icon><MoreFilled /></el-icon>
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="link">لینک اتاق</el-dropdown-item>
                <el-dropdown-item command="leave" :disabled="room.membership === 'leave'">
                  خروج از اتاق
                </el-dropdown-item>
                <el-dropdown-item command="delete" divided>
                  حذف گفتگو
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </div>
    </el-scrollbar>

    <footer class="sidebar__foot">
      <span class="sidebar__status">
        <span class="sidebar__dot" :class="{ 'sidebar__dot--on': !store.syncing }"></span>
        {{ store.syncing ? 'در حال همگام‌سازی…' : 'متصل' }}
      </span>
      <span v-if="notificationsGranted" class="sidebar__notify" title="اعلان‌ها فعال هستند">
        <el-icon><Bell /></el-icon>
      </span>
    </footer>

    <!-- Create room / DM -->
    <el-dialog v-model="createOpen" title="گفتگوی جدید" width="470px" destroy-on-close>
      <el-form label-position="top">
        <el-form-item label="نوع گفتگو">
          <el-radio-group v-model="createForm.kind">
            <el-radio-button value="room">اتاق</el-radio-button>
            <el-radio-button value="direct">گفتگوی مستقیم</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="createForm.kind === 'room'" label="نام اتاق">
          <el-input v-model="createForm.name" placeholder="مثلاً تیم فنی" />
        </el-form-item>
        <el-form-item :label="createForm.kind === 'direct' ? 'شناسه‌ی کاربر (با کاما جدا کنید)' : 'دعوت کاربران (اختیاری)'">
          <el-input v-model="createForm.invite" dir="ltr" placeholder="@user:example.org" />
        </el-form-item>
        <el-form-item v-if="createForm.kind === 'room'" label="موضوع (اختیاری)">
          <el-input v-model="createForm.topic" />
        </el-form-item>
        <el-form-item label="رمزنگاری سرتاسری">
          <el-switch v-model="createForm.encrypted" />
          <div class="dialog-hint">روشن بماند؛ گفتگو از ابتدا رمزنگاری می‌شود.</div>
        </el-form-item>
        <el-form-item v-if="createForm.kind === 'room'" label="اتاق عمومی">
          <el-switch v-model="createForm.public" />
          <div class="dialog-hint">اتاق عمومی در فهرست اتاق‌های سرور دیده می‌شود.</div>
        </el-form-item>
        <el-alert
          v-if="createForm.kind === 'room' && createForm.public"
          type="info"
          show-icon
          :closable="false"
          title="برای اتاق عمومی یک نام مستعار و لینک ورود خودکار ساخته می‌شود. بعد از ساخت، از دکمه‌ی لینک بالای اتاق آن را کپی کنید."
        />
        <el-alert v-if="dialogError" type="error" :title="dialogError" show-icon :closable="false" />
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">انصراف</el-button>
        <el-button type="primary" :loading="dialogBusy" @click="submitCreate">ساخت</el-button>
      </template>
    </el-dialog>

    <!-- Join room -->
    <el-dialog v-model="joinOpen" title="ورود به اتاق" width="430px" destroy-on-close>
      <el-form label-position="top" @submit.prevent="submitJoin">
        <el-form-item label="لینک، شناسه یا نام مستعار اتاق">
          <el-input
            v-model="joinTarget"
            dir="ltr"
            placeholder="https://matrix.to/#/#room:example.org یا #room:example.org"
          />
        </el-form-item>
        <el-alert v-if="dialogError" type="error" :title="dialogError" show-icon :closable="false" />
      </el-form>
      <template #footer>
        <el-button @click="joinOpen = false">انصراف</el-button>
        <el-button type="primary" :loading="dialogBusy" @click="submitJoin">ورود</el-button>
      </template>
    </el-dialog>
  </aside>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  ArrowLeft,
  Bell,
  ChatDotRound,
  Key,
  Link,
  Lock,
  MoreFilled,
  Plus,
  QuestionFilled,
  Search,
  Setting,
  SwitchButton,
} from '@element-plus/icons-vue'
import MxcAvatar from '../../components/MxcAvatar.vue'
import { formatTime, getOwnProfile, getRoomShareInfo, logout } from '../../services/matrix'
import { notificationsGranted } from '../../services/matrix/notifications'
import { useRoomsStore, type RoomFilter } from '../../stores/rooms'
import { useSessionStore } from '../../stores/session'
import { useVerificationStore } from '../../stores/verification'

const route = useRoute()
const router = useRouter()
const session = useSessionStore()
const store = useRoomsStore()
const verification = useVerificationStore()

const quickSearch = ref('')
const createOpen = ref(false)
const joinOpen = ref(false)
const joinTarget = ref('')
const dialogBusy = ref(false)
const dialogError = ref('')
const createForm = reactive({
  kind: 'room' as 'room' | 'direct',
  name: '',
  topic: '',
  invite: '',
  encrypted: true,
  public: false,
})

const displayName = computed(() => {
  if (session.displayName) return session.displayName
  const id = session.userId || ''
  return id.replace(/^@/, '').split(':')[0] || 'من'
})

const filterOptions = computed(() => [
  { label: 'همه', value: 'all' as RoomFilter },
  {
    label: store.unreadTotal ? `خوانده‌نشده (${toFa(store.unreadTotal)})` : 'خوانده‌نشده',
    value: 'unread' as RoomFilter,
  },
  {
    label: store.inviteCount ? `دعوت‌ها (${toFa(store.inviteCount)})` : 'دعوت‌ها',
    value: 'invites' as RoomFilter,
  },
])

const homeserverLabel = computed(() => (session.homeserver || '').replace(/^https?:\/\//, ''))

function toFa(value: number): string {
  return new Intl.NumberFormat('fa-IR').format(value)
}

onMounted(async () => {
  await store.load()
  // The profile (display name/avatar) is small; load it once for the sidebar.
  try {
    const profile = await getOwnProfile()
    session.setProfile(profile)
  } catch {
    // Not fatal; the account ID remains visible.
  }
})

watch(
  () => store.authExpired,
  async (expired) => {
    if (!expired) return
    ElMessage.warning('نشست شما منقضی شده است. دوباره وارد شوید.')
    await doLogout(false)
  },
)

function onFilterChange(value: string | number | boolean) {
  store.filter = value as RoomFilter
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const area = document.createElement('textarea')
      area.value = text
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      const copied = document.execCommand('copy')
      area.remove()
      return copied
    } catch {
      return false
    }
  }
}

async function onRoomCommand(command: string, roomId: string) {
  if (command === 'link') {
    try {
      const info = getRoomShareInfo(roomId)
      if (await copyText(info.link)) {
        ElMessage.success(`لینک اتاق کپی شد: ${info.link}`)
      } else {
        ElMessage.info(`لینک اتاق: ${info.link}`)
      }
    } catch (e) {
      ElMessage.error(e instanceof Error ? e.message : 'ساخت لینک اتاق ناموفق بود.')
    }
    return
  }
  if (command === 'leave') {
    try {
      await ElMessageBox.confirm('از این اتاق خارج می‌شوید؟', 'خروج از اتاق', {
        confirmButtonText: 'خروج',
        cancelButtonText: 'انصراف',
        type: 'warning',
      })
    } catch {
      return
    }
    try {
      await store.leave(roomId)
      if (route.params.roomId === roomId) await router.replace({ name: 'home' })
    } catch (e) {
      ElMessage.error(e instanceof Error ? e.message : 'خروج از اتاق ناموفق بود.')
    }
    return
  }
  if (command === 'delete') {
    try {
      await ElMessageBox.confirm(
        'این گفتگو از فهرست شما حذف می‌شود. برای دیگران و روی سرور باقی می‌ماند. ادامه می‌دهید؟',
        'حذف گفتگو',
        { confirmButtonText: 'حذف', cancelButtonText: 'انصراف', type: 'warning' },
      )
    } catch {
      return
    }
    try {
      const room = store.rooms.find((item) => item.roomId === roomId)
      if (room && room.membership !== 'leave') await store.leave(roomId)
      await store.forget(roomId)
      if (route.params.roomId === roomId) await router.replace({ name: 'home' })
      ElMessage.success('گفتگو حذف شد.')
    } catch (e) {
      ElMessage.error(e instanceof Error ? e.message : 'حذف گفتگو ناموفق بود.')
    }
  }
}

function openRoom(roomId: string) {
  router.push({ name: 'room', params: { roomId } })
}

function goSearch() {
  const query = quickSearch.value.trim()
  if (!query) return
  router.push({ name: 'search', query: { q: query } })
}

function goSecurity() {
  router.push({ name: 'security' })
}

function goSettings() {
  router.push({ name: 'settings' })
}

function startTour() {
  window.dispatchEvent(new CustomEvent('matrix-desktop:start-tour'))
}

function openCreate() {
  dialogError.value = ''
  createForm.kind = 'room'
  createForm.name = ''
  createForm.topic = ''
  createForm.invite = ''
  createForm.encrypted = true
  createForm.public = false
  createOpen.value = true
}

function openJoin() {
  dialogError.value = ''
  joinTarget.value = ''
  joinOpen.value = true
}

async function submitCreate() {
  dialogError.value = ''
  const invite = createForm.invite
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  if (createForm.kind === 'direct' && invite.length === 0) {
    dialogError.value = 'برای گفتگوی مستقیم، شناسه‌ی کاربر را وارد کنید.'
    return
  }
  if (createForm.kind === 'room' && !createForm.name.trim()) {
    dialogError.value = 'نام اتاق را وارد کنید.'
    return
  }
  dialogBusy.value = true
  try {
    const roomId = await store.create({
      name: createForm.kind === 'direct' ? undefined : createForm.name,
      topic: createForm.kind === 'direct' ? undefined : createForm.topic,
      invite,
      encrypted: createForm.encrypted,
      public: createForm.kind === 'room' && createForm.public,
      isDirect: createForm.kind === 'direct',
    })
    createOpen.value = false
    if (roomId) {
      if (createForm.public) {
        ElMessage.success('اتاق عمومی ساخته شد. از دکمه‌ی لینک بالای اتاق، لینک دعوت را کپی کنید.')
      }
      router.push({ name: 'room', params: { roomId } })
    }
  } catch (e) {
    dialogError.value = e instanceof Error ? e.message : 'ساخت اتاق ناموفق بود.'
  } finally {
    dialogBusy.value = false
  }
}

async function submitJoin() {
  dialogError.value = ''
  if (!joinTarget.value.trim()) {
    dialogError.value = 'لینک، شناسه یا نام مستعار اتاق را وارد کنید.'
    return
  }
  dialogBusy.value = true
  try {
    const roomId = await store.join(joinTarget.value)
    joinOpen.value = false
    if (roomId) router.push({ name: 'room', params: { roomId } })
  } catch (e) {
    dialogError.value = e instanceof Error ? e.message : 'ورود به اتاق ناموفق بود.'
  } finally {
    dialogBusy.value = false
  }
}

async function acceptInvite(roomId: string) {
  try {
    await store.join(roomId)
    router.push({ name: 'room', params: { roomId } })
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'پذیرفتن دعوت ناموفق بود.')
  }
}

async function declineInvite(roomId: string) {
  try {
    await ElMessageBox.confirm('این دعوت‌نامه رد شود؟', 'رد دعوت', {
      confirmButtonText: 'رد کردن',
      cancelButtonText: 'انصراف',
      type: 'warning',
    })
    await store.leave(roomId)
  } catch {
    // Cancelled.
  }
}

async function doLogout(confirm: boolean) {
  if (confirm) {
    try {
      await ElMessageBox.confirm(
        'از حساب خارج می‌شوید. اگر کلید بازیابی را ذخیره نکرده‌اید، پیام‌های رمزنگاری‌شده‌ی قدیمی ممکن است دیگر قابل خواندن نباشند. ادامه می‌دهید؟',
        'خروج از حساب',
        {
          confirmButtonText: 'خروج',
          cancelButtonText: 'انصراف',
          type: 'warning',
        },
      )
    } catch {
      return
    }
  }
  try {
    await logout()
  } catch {
    // Even if cleanup fails, clear the local UI session.
  }
  verification.dispose()
  store.clear()
  session.clear()
  await router.replace({ name: 'login' })
}
</script>

<style scoped>
.sidebar {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  background:
    radial-gradient(600px 320px at 50% -20%, rgb(36 74 60 / 18%), transparent 70%),
    var(--sidebar-bg);
  border-inline-end: 1px solid var(--line);
}
.sidebar__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 16px 12px;
}
.sidebar__brand {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}
.sidebar__logo {
  width: 40px;
  height: 40px;
  border-radius: 13px;
  display: grid;
  place-items: center;
  font-weight: 800;
  font-size: 18px;
  color: var(--gold);
  background: linear-gradient(145deg, #1c3a2e, #0f2019);
  border: 1px solid rgb(198 167 106 / 35%);
  box-shadow: 0 6px 18px rgb(0 0 0 / 35%), inset 0 1px 0 rgb(255 255 255 / 5%);
  flex: 0 0 auto;
}
.sidebar__brand-text {
  min-width: 0;
}
.sidebar__title {
  font-weight: 800;
  font-size: 15px;
  color: var(--platinum);
}
.sidebar__subtitle {
  font-size: 10px;
  color: var(--muted);
  direction: ltr;
  text-align: right;
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sidebar__user {
  border: 1px solid rgb(198 167 106 / 22%);
  background: var(--graphite-2);
  padding: 2px;
  border-radius: 13px;
  cursor: pointer;
  transition: border-color 0.18s, box-shadow 0.18s;
}
.sidebar__user:hover {
  border-color: var(--gold);
  box-shadow: 0 0 0 3px rgb(198 167 106 / 10%);
}
.sidebar__actions {
  display: flex;
  gap: 8px;
  padding: 0 16px 10px;
}
.sidebar__new {
  flex: 1;
}
.sidebar__search {
  padding: 0 16px 10px;
}
.sidebar__search-icon {
  color: var(--gold);
}
.sidebar__filters {
  padding: 0 16px 10px;
}
.sidebar__alert {
  margin: 0 12px 8px;
}
.sidebar__scroll {
  flex: 1;
  min-height: 0;
}
.sidebar__list {
  padding: 0 8px 10px;
}
.sidebar__skeleton {
  padding: 8px;
}
.sidebar__empty {
  text-align: center;
  color: var(--muted);
  font-size: 12px;
  padding: 38px 16px;
  line-height: 1.9;
}
.sidebar__empty-icon {
  font-size: 26px;
  color: var(--gold);
  margin-bottom: 8px;
}
.room {
  display: flex;
  gap: 10px;
  width: 100%;
  text-align: start;
  border: 1px solid transparent;
  background: transparent;
  padding: 8px;
  border-radius: 14px;
  cursor: pointer;
  transition: background 0.16s, border-color 0.16s;
  position: relative;
  margin-bottom: 2px;
}
.room:hover {
  background: rgb(255 255 255 / 3%);
  border-color: var(--line);
}
.room__menu {
  position: absolute;
  inset-inline-end: 6px;
  top: 6px;
  opacity: 0.55;
  transition: opacity 0.15s;
}
.room:hover .room__menu,
.room:focus-within .room__menu,
.room--active .room__menu {
  opacity: 1;
}
.room__menu-btn {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  border: 1px solid rgb(198 167 106 / 26%);
  background: rgb(16 19 21 / 88%);
  color: var(--gold);
  cursor: pointer;
}
.room__menu-btn:hover {
  background: var(--emerald);
}
.room--active {
  background: linear-gradient(135deg, rgb(36 74 60 / 55%), rgb(27 58 46 / 30%));
  border-color: rgb(198 167 106 / 28%);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 4%);
}
.room--unread .room__name {
  color: #f6f4ee;
}
.room__body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-top: 2px;
}
.room__top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.room__name {
  font-weight: 700;
  font-size: 13px;
  color: var(--silver);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.room__time {
  font-size: 10px;
  color: var(--muted);
  flex: 0 0 auto;
}
.room__preview {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--muted);
  font-size: 11px;
  min-width: 0;
}
.room__lock {
  font-size: 10px;
  color: var(--gold);
  flex: 0 0 auto;
}
.room__last {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.room__invite-label {
  color: var(--gold);
  font-weight: 600;
}
.room__invite-actions {
  display: flex;
  gap: 6px;
  margin-top: 4px;
}
.room__badges {
  position: absolute;
  inset-inline-end: 8px;
  bottom: 10px;
}
.room__badge {
  display: inline-block;
  min-width: 18px;
  text-align: center;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--emerald-bright);
  color: #f0f5f1;
  font-size: 10px;
  font-weight: 700;
  border: 1px solid rgb(198 167 106 / 18%);
}
.room__badge--mention {
  background: #8d3d3d;
}
.sidebar__foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 9px 16px;
  border-top: 1px solid var(--line);
  font-size: 10px;
  color: var(--muted);
}
.sidebar__status {
  display: flex;
  align-items: center;
  gap: 6px;
}
.sidebar__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--gold);
}
.sidebar__dot--on {
  background: #63a883;
  box-shadow: 0 0 8px rgb(99 168 131 / 45%);
}
.sidebar__notify {
  color: var(--gold);
  display: inline-flex;
}
.dialog-hint {
  font-size: 11px;
  color: var(--muted);
  margin-top: 4px;
}
.profile {
  padding: 2px;
}
.profile__head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 4px 2px 0;
}
.profile__identity {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.profile__identity strong {
  color: var(--platinum);
  font-size: 14px;
}
.profile__identity span {
  color: var(--muted);
  font-size: 10px;
  direction: ltr;
  overflow: hidden;
  text-overflow: ellipsis;
}
.profile :deep(.el-divider--horizontal) {
  margin: 12px 0;
}
.profile__action {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  border: 1px solid transparent;
  background: transparent;
  color: var(--silver);
  padding: 9px 10px;
  border-radius: 10px;
  cursor: pointer;
  font-size: 12px;
  text-align: start;
  transition: background 0.15s, color 0.15s;
}
.profile__action:hover {
  background: rgb(198 167 106 / 9%);
  color: var(--gold-soft);
  border-color: rgb(198 167 106 / 16%);
}
.profile__action--danger {
  color: #d99191;
}
.profile__action--danger:hover {
  background: rgb(194 91 91 / 10%);
  color: #efb0b0;
}
.profile__arrow {
  margin-inline-start: auto;
  font-size: 12px;
  color: var(--muted);
}
</style>
