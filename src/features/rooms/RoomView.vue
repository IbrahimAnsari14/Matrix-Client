<template>
  <div class="room">
    <header class="room__header">
      <el-tooltip content="بازگشت" placement="bottom">
        <el-button text circle class="room__back" aria-label="بازگشت" title="بازگشت" @click="router.push({ name: 'home' })">
          <el-icon><ArrowRight /></el-icon>
        </el-button>
      </el-tooltip>

      <template v-if="store.details">
        <MxcAvatar :mxc="store.details.avatarMxc" :name="store.details.name" :size="42" />
        <div class="room__title">
          <div class="room__name">
            {{ store.details.name }}
            <el-tooltip v-if="store.details.encrypted" content="رمزنگاری سرتاسری" placement="top">
              <el-icon class="room__lock"><Lock /></el-icon>
            </el-tooltip>
          </div>
          <div class="room__sub">
            <span v-if="store.details.membership === 'invite'">دعوت‌نامه</span>
            <span v-else>{{ toFa(store.details.memberCount) }} عضو</span>
            <span v-if="store.details.isDirect">• گفتگوی مستقیم</span>
            <span v-if="!store.details.encrypted" class="room__unencrypted">بدون رمزنگاری</span>
          </div>
        </div>
      </template>
      <div v-else class="room__title">
        <el-skeleton :rows="1" animated style="width: 200px" />
      </div>

      <div class="room__actions">
        <el-tooltip content="جستجو در این اتاق" placement="bottom">
          <el-button text circle aria-label="جستجو در این اتاق" title="جستجو در این اتاق" @click="searchInRoom">
            <el-icon><Search /></el-icon>
          </el-button>
        </el-tooltip>
        <el-tooltip content="لینک اتاق" placement="bottom">
          <el-button text circle aria-label="لینک اتاق" title="لینک اتاق" @click="openShare">
            <el-icon><Link /></el-icon>
          </el-button>
        </el-tooltip>
        <el-tooltip content="اعضای اتاق" placement="bottom">
          <el-button text circle aria-label="اعضای اتاق" title="اعضای اتاق" @click="membersOpen = true">
            <el-icon><User /></el-icon>
          </el-button>
        </el-tooltip>
        <el-dropdown trigger="click" @command="onCommand">
          <el-button text circle aria-label="بیشتر" title="بیشتر">
            <el-icon><MoreFilled /></el-icon>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="members">اعضای اتاق</el-dropdown-item>
              <el-dropdown-item command="share">لینک اتاق</el-dropdown-item>
              <el-dropdown-item command="index">ایندکس تاریخچه برای جستجو</el-dropdown-item>
              <el-dropdown-item command="read">علامت‌گذاری به‌عنوان خوانده‌شده</el-dropdown-item>
              <el-dropdown-item command="leave" divided :disabled="store.details?.membership === 'leave'">
                خروج از اتاق
              </el-dropdown-item>
              <el-dropdown-item command="delete" :disabled="store.details?.membership === 'leave'">
                حذف گفتگو
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </header>

    <el-alert
      v-if="store.error"
      class="room__alert"
      type="error"
      :title="store.error"
      show-icon
      closable
      @close="store.clearError"
    />

    <div v-if="store.details && !store.details.encrypted" class="room__notice">
      <el-icon><WarningFilled /></el-icon>
      این اتاق رمزنگاری سرتاسری ندارد. پیام‌ها روی سرور قابل خواندن ذخیره می‌شوند.
    </div>

    <div v-if="decryptionFailures > 0" class="room__notice room__notice--gold">
      <el-icon><Lock /></el-icon>
      {{ toFa(decryptionFailures) }} پیام قابل رمزگشایی نیست.
      <router-link :to="{ name: 'security' }" class="room__notice-link">بازیابی کلید پیام‌ها</router-link>
    </div>

    <div v-if="store.details?.membership === 'invite'" class="room__invite-banner">
      <p>شما به این اتاق دعوت شده‌اید.</p>
      <div class="room__invite-actions">
        <el-button type="primary" :loading="joining" @click="joinInvite">پذیرفتن دعوت</el-button>
        <el-button :loading="joining" @click="declineInvite">رد کردن</el-button>
      </div>
    </div>

    <div ref="listEl" class="room__messages" @scroll="onScroll">
      <div v-if="store.canLoadOlder" class="room__more">
        <el-button size="small" text :loading="store.loadingOlder" @click="loadMore">
          پیام‌های قدیمی‌تر
        </el-button>
      </div>

      <el-skeleton v-if="store.loading && !store.messages.length" :rows="8" animated class="room__skeleton" />

      <div v-else-if="!store.messages.length" class="room__empty">
        <el-icon><ChatDotRound /></el-icon>
        <p>هنوز پیامی در این اتاق نیست.</p>
        <p v-if="store.details?.encrypted" class="room__empty-hint">اولین پیام را بنویسید یا صدا ضبط کنید.</p>
      </div>

      <div class="room__list">
        <template v-for="(message, index) in store.messages" :key="message.id">
          <div v-if="dayLabel(index)" class="room__day"><span>{{ dayLabel(index) }}</span></div>
          <MessageItem
            :message="message"
            :group-start="isGroupStart(index)"
            @edit="openEdit"
            @redact="confirmRedact"
            @retry="retryDecrypt"
          />
        </template>
      </div>

      <div v-if="store.typingUsers.length" class="room__typing">
        {{ typingLabel }} در حال نوشتن…
      </div>
    </div>

    <div v-if="!atBottom" class="room__jump" @click="scrollToBottom()">
      <el-icon><ArrowDown /></el-icon>
      جدیدترین پیام
    </div>

    <footer v-if="store.details?.membership === 'join'" class="room__composer">
      <el-alert
        v-if="recorder.error.value"
        class="room__rec-error"
        type="error"
        :title="recorder.error.value"
        show-icon
        :closable="false"
      />
      <div v-if="recorder.recording.value" class="recorder">
        <span class="recorder__dot"></span>
        <span class="recorder__time">{{ formatDuration(recorder.durationMs.value) }}</span>
        <span class="recorder__wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>
        <span class="recorder__hint">در حال ضبط صدا…</span>
        <div class="recorder__actions">
          <el-button text @click="cancelRecording">حذف</el-button>
          <el-button type="primary" :loading="sendingVoice" @click="finishRecording">
            ارسال صدا
          </el-button>
        </div>
      </div>
      <div v-else class="room__composer-box">
        <el-tooltip
          :content="canRecord ? 'ضبط پیام صوتی' : 'ضبط صدا پشتیبانی نمی‌شود'"
          placement="top"
        >
          <el-button
            circle
            class="room__mic"
            aria-label="ضبط پیام صوتی"
            title="ضبط پیام صوتی"
            :disabled="!canRecord || store.sending || uploadingFile"
            @click="startRecording"
          >
            <el-icon><Microphone /></el-icon>
          </el-button>
        </el-tooltip>
        <el-tooltip content="ارسال فایل (هر نوع)" placement="top">
          <el-button
            circle
            aria-label="ارسال فایل"
            title="ارسال فایل"
            :disabled="store.sending || uploadingFile"
            @click="fileInput?.click()"
          >
            <el-icon><Paperclip /></el-icon>
          </el-button>
        </el-tooltip>
        <el-input
          v-model="draft"
          type="textarea"
          :autosize="{ minRows: 1, maxRows: 6 }"
          resize="none"
          :placeholder="store.details.encrypted ? 'پیام رمزنگاری‌شده بنویسید… (Enter برای ارسال)' : 'پیام بنویسید… (Enter برای ارسال)'"
          :disabled="store.sending"
          @keydown.enter.exact.prevent="onSend"
          @input="store.notifyTyping"
        />
        <el-button
          type="primary"
          class="room__send"
          :loading="store.sending"
          :disabled="!draft.trim()"
          @click="onSend"
        >
          <el-icon><Promotion /></el-icon>
          ارسال
        </el-button>
      </div>
      <div class="room__composer-hint">
        <span v-if="store.details.encrypted">🔒 رمزنگاری سرتاسری فعال است.</span>
        <span v-else>⚠️ این اتاق رمزنگاری ندارد.</span>
      </div>
    </footer>
    <footer v-else-if="store.details" class="room__composer room__composer--disabled">
      شما عضو این اتاق نیستید.
    </footer>

    <input
      ref="fileInput"
      type="file"
      class="room__file-input"
      @change="onFileSelected"
    />

    <!-- Members / invite drawer -->
    <el-drawer v-model="membersOpen" title="اعضای اتاق" size="380px">
      <div class="drawer">
        <div class="drawer__invite">
          <el-input
            v-model="inviteTarget"
            dir="ltr"
            placeholder="@user:example.org"
            :disabled="store.details?.membership !== 'join'"
            @keyup.enter="submitInvite"
          >
            <template #append>
              <el-button :loading="inviting" :disabled="store.details?.membership !== 'join'" @click="submitInvite">
                دعوت
              </el-button>
            </template>
          </el-input>
          <el-alert v-if="dialogError" type="error" :title="dialogError" show-icon :closable="false" />
        </div>
        <el-divider />
        <div class="members">
          <div v-for="member in store.details?.members ?? []" :key="member.userId" class="members__item">
            <MxcAvatar :mxc="member.avatarMxc" :name="member.name" :size="36" />
            <div class="members__body">
              <div class="members__name">
                {{ member.name }}
                <span v-if="member.userId === session.userId" class="members__me">(شما)</span>
              </div>
              <code class="members__id" dir="ltr">{{ member.userId }}</code>
            </div>
          </div>
          <el-empty v-if="!store.details?.members.length" description="عضوی پیدا نشد." :image-size="60" />
        </div>
      </div>
    </el-drawer>

    <!-- Room link -->
    <el-dialog v-model="shareOpen" title="لینک اتاق" width="540px">
      <el-alert
        :type="sharePublic ? 'success' : 'info'"
        show-icon
        :closable="false"
        :title="sharePublic ? 'این اتاق عمومی است و همه می‌توانند با این لینک وارد شوند.' : 'این اتاق عمومی نیست؛ فقط افراد دعوت‌شده می‌توانند وارد شوند.'"
      />
      <p class="index-text">این لینک را در Element، این برنامه یا هر کلاینت Matrix باز کنید:</p>
      <el-input v-model="shareLink" readonly dir="ltr">
        <template #append>
          <el-button @click="copyShareLink">کپی</el-button>
        </template>
      </el-input>
      <p v-if="shareAlias" class="share-alias" dir="ltr">{{ shareAlias }}</p>
      <p v-else class="share-alias">اتاق نام مستعار عمومی ندارد؛ لینک با شناسه‌ی اتاق ساخته شد.</p>
      <template #footer>
        <el-button @click="shareOpen = false">بستن</el-button>
        <el-button type="primary" @click="copyShareLink">کپی لینک</el-button>
      </template>
    </el-dialog>

    <!-- Edit -->
    <el-dialog v-model="editOpen" title="ویرایش پیام" width="470px" destroy-on-close>
      <el-input v-model="editText" type="textarea" :autosize="{ minRows: 3, maxRows: 8 }" />
      <template #footer>
        <el-button @click="editOpen = false">انصراف</el-button>
        <el-button type="primary" :loading="editBusy" :disabled="!editText.trim()" @click="saveEdit">
          ذخیره
        </el-button>
      </template>
    </el-dialog>

    <!-- Index history -->
    <el-dialog v-model="indexOpen" title="ایندکس تاریخچه" width="440px" :close-on-click-modal="false">
      <p class="index-text">
        پیام‌های رمزگشایی‌شده‌ی این اتاق در پایگاه‌داده‌ی رمزنگاری‌شده‌ی محلی ایندکس می‌شوند.
        حداکثر ۵۰۰ پیام بارگذاری می‌شود.
      </p>
      <el-progress :percentage="indexProgress" :stroke-width="8" />
      <template #footer>
        <el-button :disabled="indexing" @click="indexOpen = false">بستن</el-button>
        <el-button type="primary" :loading="indexing" @click="runIndexHistory">شروع</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  ArrowDown,
  ArrowRight,
  ChatDotRound,
  Link,
  Lock,
  Microphone,
  MoreFilled,
  Paperclip,
  Promotion,
  Search,
  User,
  WarningFilled,
} from '@element-plus/icons-vue'
import MxcAvatar from '../../components/MxcAvatar.vue'
import MessageItem from '../../components/MessageItem.vue'
import {
  formatDay,
  getRoomShareInfo,
  indexRoomHistory,
  inviteUser,
  retryMessageDecryption,
  sendAttachmentMessage,
  sendVoiceMessage,
  type ChatMessage,
} from '../../services/matrix'
import {
  canRecordVoice,
  formatDuration,
  convertVoiceToWav,
  getAudioDuration,
  useVoiceRecorder,
} from '../../composables/useVoiceRecorder'
import { getImageDimensions, getVideoMetadata } from '../../services/mediaMetadata'
import { useRoomsStore } from '../../stores/rooms'
import { useSessionStore } from '../../stores/session'
import { useTimelineStore } from '../../stores/timeline'

const route = useRoute()
const router = useRouter()
const session = useSessionStore()
const rooms = useRoomsStore()
const store = useTimelineStore()
const recorder = useVoiceRecorder()

const draft = ref('')
const listEl = ref<HTMLElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const atBottom = ref(true)
const joining = ref(false)
const membersOpen = ref(false)
const shareOpen = ref(false)
const shareLink = ref('')
const shareAlias = ref<string | null>(null)
const sharePublic = ref(false)
const inviteTarget = ref('')
const inviting = ref(false)
const dialogError = ref('')
const editOpen = ref(false)
const editBusy = ref(false)
const editText = ref('')
const editTarget = ref<ChatMessage | null>(null)
const indexOpen = ref(false)
const indexing = ref(false)
const indexProgress = ref(0)
const sendingVoice = ref(false)
const uploadingFile = ref(false)
const canRecord = canRecordVoice()
let loadingMore = false
let autoStopping = false
let openSequence = 0

const decryptionFailures = computed(
  () => store.messages.filter((message) => message.decryptionFailed).length,
)

const typingLabel = computed(() => {
  const names = store.typingUsers
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} و ${names[1]}`
  return `${names[0]} و ${names.length - 1} نفر دیگر`
})

function toFa(value: number): string {
  return new Intl.NumberFormat('fa-IR').format(value)
}

function sameDay(a: number, b: number): boolean {
  const first = new Date(a)
  const second = new Date(b)
  return (
    first.getFullYear() === second.getFullYear() &&
    first.getMonth() === second.getMonth() &&
    first.getDate() === second.getDate()
  )
}

function dayLabel(index: number): string {
  const current = store.messages[index]
  if (!current) return ''
  if (index === 0) return formatDay(current.ts)
  const previous = store.messages[index - 1]
  return sameDay(previous.ts, current.ts) ? '' : formatDay(current.ts)
}

function isGroupStart(index: number): boolean {
  const current = store.messages[index]
  if (!current || index === 0) return true
  const previous = store.messages[index - 1]
  return (
    previous.sender !== current.sender ||
    !sameDay(previous.ts, current.ts) ||
    current.ts - previous.ts > 5 * 60 * 1000 ||
    previous.msgtype === 'm.emote' ||
    current.msgtype === 'm.emote'
  )
}

async function openRoom(roomId: string) {
  if (!roomId) return
  const sequence = ++openSequence
  await rooms.load().catch(() => undefined)
  if (sequence !== openSequence) return
  atBottom.value = true
  store.open(roomId)
  nextTick(async () => {
    if (sequence !== openSequence) return
    scrollToBottom(false)
    await focusFromQuery()
  })
}

watch(
  () => route.params.roomId,
  (roomId) => openRoom(String(roomId ?? '')),
  { immediate: true },
)

watch(
  () => store.messages.length,
  async () => {
    if (loadingMore) return
    if (atBottom.value) {
      await nextTick()
      scrollToBottom(false)
      store.markRead()
    }
  },
)

watch(
  () => recorder.durationMs.value,
  (duration) => {
    if (duration >= 5 * 60 * 1000 && recorder.recording.value && !autoStopping) {
      autoStopping = true
      finishRecording().finally(() => {
        autoStopping = false
      })
    }
  },
)

function onScroll() {
  const el = listEl.value
  if (!el) return
  const distance = Math.abs(el.scrollHeight - el.clientHeight - Math.abs(el.scrollTop))
  atBottom.value = distance < 90
  if (atBottom.value) store.markRead()
}

function scrollToBottom(smooth = true) {
  const el = listEl.value
  if (!el) return
  el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  atBottom.value = true
}

async function loadMore() {
  const el = listEl.value
  if (!el) return
  const before = el.scrollHeight
  loadingMore = true
  try {
    await store.loadOlder()
    await nextTick()
    el.scrollTop += el.scrollHeight - before
  } finally {
    loadingMore = false
  }
}

async function onSend() {
  const text = draft.value
  if (!text.trim() || store.sending) return
  draft.value = ''
  atBottom.value = true
  const ok = await store.send(text)
  if (!ok) {
    draft.value = text
  } else {
    await nextTick()
    scrollToBottom()
  }
}

async function startRecording() {
  if (sendingVoice.value) return
  try {
    await recorder.start()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'شروع ضبط صدا ناموفق بود.')
  }
}

async function finishRecording() {
  if (!recorder.recording.value || sendingVoice.value) return
  let result
  try {
    result = await recorder.stop()
  } catch {
    ElMessage.error('پایان ضبط صدا ناموفق بود.')
    return
  }
  if (!result) return
  if (result.durationMs < 400) {
    ElMessage.warning('صدای ضبط‌شده بسیار کوتاه است.')
    return
  }
  await sendRecording(result.blob, result.durationMs, result.mimetype)
}

function cancelRecording() {
  recorder.cancel()
}

async function sendRecording(blob: Blob, durationMs: number, mimetype: string) {
  sendingVoice.value = true
  try {
    // WAV is the safest common denominator across WebKitGTK, Chromium and
    // Firefox. If decoding fails, keep the original recording rather than
    // dropping the user's voice message.
    const wav = await convertVoiceToWav(blob)
    const outgoing = wav ?? blob
    const outgoingMime = wav ? 'audio/wav' : mimetype
    await sendVoiceMessage(store.roomId, outgoing, { durationMs, mimetype: outgoingMime })
    store.refresh()
    atBottom.value = true
    await nextTick()
    scrollToBottom()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'ارسال پیام صوتی ناموفق بود.')
  } finally {
    sendingVoice.value = false
  }
}

async function onFileSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (file.size > 100 * 1024 * 1024) {
    ElMessage.error('حجم فایل نباید بیشتر از ۱۰۰ مگابایت باشد.')
    return
  }
  uploadingFile.value = true
  try {
    const mimetype = file.type || 'application/octet-stream'
    let width: number | undefined
    let height: number | undefined
    let durationMs: number | undefined
    if (mimetype.startsWith('image/')) {
      const dimensions = await getImageDimensions(file)
      width = dimensions?.width
      height = dimensions?.height
    } else if (mimetype.startsWith('video/')) {
      const metadata = await getVideoMetadata(file)
      width = metadata?.width
      height = metadata?.height
      durationMs = metadata?.durationMs
    } else if (mimetype.startsWith('audio/')) {
      durationMs = await getAudioDuration(file)
    }
    await sendAttachmentMessage(store.roomId, file, file.name || 'attachment', mimetype, {
      width,
      height,
      durationMs,
    })
    store.refresh()
    atBottom.value = true
    await nextTick()
    scrollToBottom()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'ارسال فایل ناموفق بود.')
  } finally {
    uploadingFile.value = false
  }
}

async function joinInvite() {
  joining.value = true
  try {
    await rooms.join(store.roomId)
    store.reloadDetails()
    store.refresh()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'پذیرفتن دعوت ناموفق بود.')
  } finally {
    joining.value = false
  }
}

async function declineInvite() {
  joining.value = true
  try {
    await rooms.leave(store.roomId)
    await router.replace({ name: 'home' })
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'رد دعوت ناموفق بود.')
  } finally {
    joining.value = false
  }
}

async function retryDecrypt(message: ChatMessage) {
  try {
    const ok = await retryMessageDecryption(message.roomId, message.eventId)
    if (ok) {
      store.refresh()
      ElMessage.success('پیام رمزگشایی شد.')
    } else {
      ElMessage.warning('کلید این پیام هنوز روی دستگاه نیست. دستگاه را تأیید کنید یا با کلید بازیابی وارد شوید.')
    }
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'تلاش دوباره ناموفق بود.')
  }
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

async function openShare() {
  try {
    const info = getRoomShareInfo(store.roomId)
    shareLink.value = info.link
    shareAlias.value = info.canonicalAlias
    sharePublic.value = info.isPublic
    shareOpen.value = true
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'ساخت لینک اتاق ناموفق بود.')
  }
}

async function copyShareLink() {
  if (!shareLink.value) return
  if (await copyText(shareLink.value)) {
    ElMessage.success('لینک اتاق کپی شد.')
  } else {
    ElMessage.warning('کپی خودکار ممکن نشد؛ لینک را دستی انتخاب کنید.')
  }
}

async function onCommand(command: string) {
  if (command === 'members') {
    membersOpen.value = true
  } else if (command === 'share') {
    await openShare()
  } else if (command === 'index') {
    indexProgress.value = 0
    indexOpen.value = true
  } else if (command === 'read') {
    store.markRead()
    ElMessage.success('اتاق به‌عنوان خوانده‌شده علامت زده شد.')
  } else if (command === 'leave') {
    await leaveRoom()
  } else if (command === 'delete') {
    await deleteChat()
  }
}

async function deleteChat() {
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
    if (store.details?.membership !== 'leave') {
      await rooms.leave(store.roomId)
    }
    await rooms.forget(store.roomId)
    await router.replace({ name: 'home' })
    ElMessage.success('گفتگو حذف شد.')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'حذف گفتگو ناموفق بود.')
  }
}

async function leaveRoom() {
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
    await rooms.leave(store.roomId)
    await router.replace({ name: 'home' })
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'خروج از اتاق ناموفق بود.')
  }
}

async function submitInvite() {
  dialogError.value = ''
  if (!inviteTarget.value.trim()) {
    dialogError.value = 'شناسه‌ی کاربر را وارد کنید.'
    return
  }
  inviting.value = true
  try {
    await inviteUser(store.roomId, inviteTarget.value)
    inviteTarget.value = ''
    ElMessage.success('دعوت ارسال شد.')
    store.reloadDetails()
  } catch (e) {
    dialogError.value = e instanceof Error ? e.message : 'دعوت ناموفق بود.'
  } finally {
    inviting.value = false
  }
}

function openEdit(message: ChatMessage) {
  editTarget.value = message
  editText.value = message.body
  editOpen.value = true
}

async function saveEdit() {
  if (!editTarget.value) return
  editBusy.value = true
  try {
    const ok = await store.edit(editTarget.value.eventId, editText.value)
    if (ok) editOpen.value = false
  } finally {
    editBusy.value = false
  }
}

async function confirmRedact(message: ChatMessage) {
  try {
    await ElMessageBox.confirm('این پیام برای همه‌ی اعضا حذف می‌شود. ادامه می‌دهید؟', 'حذف پیام', {
      confirmButtonText: 'حذف',
      cancelButtonText: 'انصراف',
      type: 'warning',
    })
  } catch {
    return
  }
  await store.redact(message.eventId)
}

async function runIndexHistory() {
  if (indexing.value) return
  indexing.value = true
  indexProgress.value = 5
  try {
    const total = await indexRoomHistory(store.roomId, 500, (count) => {
      indexProgress.value = Math.min(95, Math.round((count / 500) * 100))
    })
    indexProgress.value = 100
    ElMessage.success(`${toFa(total)} پیام در دسترس ایندکس شد.`)
    setTimeout(() => (indexOpen.value = false), 600)
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'ایندکس تاریخچه ناموفق بود.')
  } finally {
    indexing.value = false
  }
}

function searchInRoom() {
  router.push({ name: 'search', query: { room: store.roomId } })
}

async function focusFromQuery() {
  const eventId = String(route.query.event ?? '')
  if (!eventId) return
  for (let attempt = 0; attempt < 12; attempt++) {
    const el = listEl.value?.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(eventId)}"]`)
    if (el) {
      el.scrollIntoView({ block: 'center' })
      el.classList.add('message--focus')
      setTimeout(() => el.classList.remove('message--focus'), 2200)
      return
    }
    if (!store.canLoadOlder) return
    await store.loadOlder()
    await nextTick()
  }
}

watch(
  () => route.query.event,
  () => nextTick(() => focusFromQuery()),
)

onUnmounted(() => {
  openSequence++
  recorder.cancel()
  store.close()
})
</script>

<style scoped>
.room {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  position: relative;
  background:
    radial-gradient(900px 500px at 50% 0%, rgb(36 74 60 / 10%), transparent 65%),
    var(--main-bg);
}
.room__header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--line);
  background: rgb(19 23 22 / 82%);
  backdrop-filter: blur(10px);
  flex: 0 0 auto;
  z-index: 2;
}
.room__back {
  color: var(--gold);
  font-size: 17px;
}
.room__title {
  flex: 1;
  min-width: 0;
}
.room__name {
  font-weight: 700;
  font-size: 15px;
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--platinum);
}
.room__lock {
  font-size: 12px;
  color: var(--gold);
}
.room__sub {
  font-size: 11px;
  color: var(--muted);
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.room__unencrypted {
  color: var(--gold);
}
.room__actions {
  display: flex;
  gap: 2px;
  color: var(--silver);
}
.room__alert {
  margin: 8px 16px 0;
}
.room__notice {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 8px 16px 0;
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--graphite-2);
  border: 1px solid var(--line);
  font-size: 11px;
  color: var(--silver);
}
.room__notice--gold {
  background: #231f16;
  border-color: #5d4b29;
  color: var(--gold-soft);
}
.room__notice-link {
  color: var(--gold);
  text-decoration: none;
  font-weight: 600;
}
.room__invite-banner {
  margin: 12px 16px 0;
  padding: 14px;
  border-radius: 12px;
  background: rgb(36 74 60 / 28%);
  border: 1px solid rgb(198 167 106 / 20%);
  text-align: center;
}
.room__invite-banner p {
  margin: 0 0 10px;
}
.room__invite-actions {
  display: flex;
  justify-content: center;
  gap: 8px;
}
.room__messages {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px clamp(12px, 3vw, 42px) 18px;
  display: flex;
  flex-direction: column;
}
.room__more {
  text-align: center;
  margin-bottom: 8px;
}
.room__skeleton {
  max-width: 760px;
}
.room__empty {
  margin: auto;
  text-align: center;
  color: var(--muted);
  font-size: 12px;
  line-height: 2;
}
.room__empty .el-icon {
  font-size: 30px;
  color: var(--gold);
  margin-bottom: 6px;
}
.room__empty-hint {
  font-size: 11px;
}
.room__list {
  display: flex;
  flex-direction: column;
  max-width: 1120px;
  width: 100%;
  margin: 0 auto;
}
.room__day {
  text-align: center;
  margin: 16px 0 8px;
  position: relative;
}
.room__day span {
  background: var(--main-bg);
  padding: 2px 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  font-size: 10px;
  color: var(--muted);
  position: relative;
  z-index: 1;
}
.room__day::before {
  content: '';
  position: absolute;
  inset-inline: 0;
  top: 50%;
  border-top: 1px solid var(--line);
}
.room__typing {
  max-width: 1120px;
  width: 100%;
  margin: 6px auto 0;
  font-size: 11px;
  color: var(--muted);
  font-style: italic;
}
.room__jump {
  position: absolute;
  inset-inline-end: 26px;
  bottom: 100px;
  display: flex;
  align-items: center;
  gap: 5px;
  background: var(--graphite);
  border: 1px solid rgb(198 167 106 / 35%);
  border-radius: 999px;
  padding: 6px 13px;
  font-size: 11px;
  color: var(--gold);
  cursor: pointer;
  box-shadow: 0 10px 28px rgb(0 0 0 / 40%);
  z-index: 5;
}
.room__composer {
  flex: 0 0 auto;
  padding: 10px clamp(12px, 3vw, 42px) 14px;
  border-top: 1px solid var(--line);
  background: rgb(19 23 22 / 75%);
  backdrop-filter: blur(10px);
}
.room__composer-box {
  display: flex;
  gap: 8px;
  align-items: flex-end;
  max-width: 1120px;
  margin: 0 auto;
}
.room__mic {
  color: var(--gold);
  border-color: rgb(198 167 106 / 28%);
}
.room__composer-box :deep(.el-textarea__inner) {
  border-radius: 14px;
  padding: 9px 13px;
  line-height: 1.9;
  box-shadow: none;
  background: #1a201e;
}
.room__send {
  height: 38px;
  gap: 4px;
}
.room__composer-hint {
  max-width: 1120px;
  margin: 5px auto 0;
  font-size: 10px;
  color: var(--muted);
}
.room__composer--disabled {
  text-align: center;
  color: var(--muted);
  font-size: 12px;
}
.room__file-input {
  display: none;
}
.room__rec-error {
  max-width: 1120px;
  margin: 0 auto 8px;
}
.recorder {
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 1120px;
  margin: 0 auto;
  padding: 9px 12px;
  border-radius: 14px;
  background: #211b18;
  border: 1px solid rgb(198 167 106 / 30%);
}
.recorder__dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #c25b5b;
  box-shadow: 0 0 0 4px rgb(194 91 91 / 15%);
  animation: pulse 1.2s ease-in-out infinite;
}
.recorder__time {
  font-variant-numeric: tabular-nums;
  color: var(--gold);
  direction: ltr;
  font-size: 12px;
}
.recorder__wave {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 18px;
}
.recorder__wave i {
  width: 2px;
  height: 6px;
  background: var(--gold);
  border-radius: 2px;
  animation: wave 0.7s ease-in-out infinite alternate;
}
.recorder__wave i:nth-child(2) {
  animation-delay: 0.1s;
}
.recorder__wave i:nth-child(3) {
  animation-delay: 0.2s;
}
.recorder__wave i:nth-child(4) {
  animation-delay: 0.3s;
}
.recorder__hint {
  color: var(--muted);
  font-size: 11px;
}
.recorder__actions {
  margin-inline-start: auto;
  display: flex;
  gap: 6px;
}
.share-alias {
  margin: 8px 0 0;
  color: var(--gold-soft);
  font-size: 10px;
  overflow-wrap: anywhere;
}
.index-text {
  font-size: 12px;
  line-height: 2;
  color: var(--silver);
}
.drawer {
  padding: 16px;
}
.drawer__invite {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.members {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.members__item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px;
  border-radius: 10px;
}
.members__item:hover {
  background: rgb(255 255 255 / 3%);
}
.members__body {
  min-width: 0;
}
.members__name {
  font-size: 12px;
  font-weight: 600;
  color: var(--platinum);
}
.members__me {
  color: var(--gold);
  font-size: 10px;
}
.members__id {
  font-size: 9px;
  color: var(--muted);
}
@keyframes pulse {
  50% {
    opacity: 0.5;
  }
}
@keyframes wave {
  from {
    height: 5px;
  }
  to {
    height: 17px;
  }
}
:deep(.message--focus) {
  outline: 2px solid var(--gold);
  outline-offset: 4px;
  border-radius: 10px;
}
</style>
