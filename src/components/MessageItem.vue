<template>
  <div
    class="message"
    :class="{ 'message--own': message.own, 'message--grouped': !groupStart }"
    :data-event-id="message.eventId"
  >
    <MxcAvatar
      v-if="!message.own && groupStart"
      :mxc="message.senderAvatarMxc"
      :name="message.senderName"
      :size="34"
      class="message__avatar"
    />
    <div v-else class="message__avatar-space" />

    <div class="message__column">
      <div v-if="groupStart" class="message__meta">
        <span class="message__sender">{{ message.own ? 'شما' : message.senderName }}</span>
        <span class="message__time">{{ formatTime(message.ts) }}</span>
        <el-tooltip v-if="message.encrypted" content="رمزنگاری سرتاسری" placement="top">
          <el-icon class="message__lock"><Lock /></el-icon>
        </el-tooltip>
        <span v-if="message.edited" class="message__badge">ویرایش‌شده</span>
        <span v-if="message.pending" class="message__badge">در حال ارسال…</span>
      </div>

      <div class="message__row">
        <div v-if="message.redacted" class="bubble bubble--muted">
          <el-icon><Delete /></el-icon>
          <span>این پیام حذف شده است.</span>
        </div>

        <div v-else-if="message.decryptionFailed" class="bubble bubble--warning">
          <div class="bubble__warning-title">
            <el-icon><WarningFilled /></el-icon>
            پیام رمزنگاری‌شده قابل خواندن نیست
          </div>
          <div class="bubble__warning-text">
            {{ message.decryptionReason || 'کلید این پیام روی دستگاه شما نیست.' }}
          </div>
          <code v-if="message.decryptionCode" class="bubble__warning-code" dir="ltr">{{ message.decryptionCode }}</code>
          <div class="bubble__warning-actions">
            <el-button size="small" @click="emit('retry', message)">تلاش دوباره</el-button>
            <router-link :to="{ name: 'security' }" class="bubble__warning-link">
              تنظیمات امنیت
            </router-link>
          </div>
        </div>

        <div v-else-if="message.file" class="bubble bubble--file">
          <AudioPlayer v-if="isAudio" :file="message.file" :own="message.own" />
          <MxcImage
            v-else-if="isImage"
            :file="message.file"
            :mxc="message.file.url"
            :name="message.file.name"
            :width="message.file.width"
            :height="message.file.height"
          />
          <div v-else class="file-card">
            <div class="file-card__icon" aria-hidden="true">{{ fileIcon }}</div>
            <div class="file-card__body">
              <div class="file-card__name" dir="auto">{{ message.file.name }}</div>
              <div class="file-card__size">
                {{ message.file.size ? formatBytes(message.file.size) : 'فایل' }}
              </div>
            </div>
            <el-button size="small" :icon="Download" circle @click="download" />
          </div>
        </div>

        <div v-else class="bubble" dir="auto">
          <span v-if="message.msgtype === 'm.emote'" class="bubble__emote">
            * {{ message.senderName }}
          </span>
          <span class="bubble__text">{{ message.body }}</span>
        </div>

        <el-dropdown
          v-if="message.own && !message.redacted && !message.decryptionFailed"
          trigger="click"
          class="message__actions"
          @command="onCommand"
        >
          <button class="message__actions-btn" type="button" title="عملیات پیام">
            <el-icon><MoreFilled /></el-icon>
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="edit">
                <el-icon><EditPen /></el-icon> ویرایش
              </el-dropdown-item>
              <el-dropdown-item command="redact" divided>
                <el-icon><Delete /></el-icon> حذف
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { ElMessage } from 'element-plus'
import {
  Delete,
  Download,
  EditPen,
  Lock,
  MoreFilled,
  WarningFilled,
} from '@element-plus/icons-vue'
import AudioPlayer from './AudioPlayer.vue'
import MxcAvatar from './MxcAvatar.vue'
import MxcImage from './MxcImage.vue'
import {
  downloadAttachment,
  formatBytes,
  formatTime,
  type ChatMessage,
} from '../services/matrix'

const props = defineProps<{
  message: ChatMessage
  groupStart: boolean
}>()

const emit = defineEmits<{
  edit: [message: ChatMessage]
  redact: [message: ChatMessage]
  retry: [message: ChatMessage]
}>()

const isAudio = computed(
  () =>
    props.message.msgtype === 'm.audio' ||
    (props.message.file?.mimetype?.startsWith('audio/') ?? false),
)

const isImage = computed(
  () =>
    props.message.msgtype === 'm.image' ||
    (props.message.file?.mimetype?.startsWith('image/') ?? false),
)

const fileIcon = computed(() => {
  const mime = props.message.file?.mimetype ?? ''
  if (mime.startsWith('video/')) return '🎬'
  if (mime.includes('pdf')) return '📕'
  if (mime.includes('zip') || mime.includes('compressed')) return '🗜️'
  return '📎'
})

async function download() {
  if (!props.message.file) return
  try {
    await downloadAttachment(props.message.file)
  } catch {
    ElMessage.error('دانلود فایل ناموفق بود.')
  }
}

function onCommand(command: string) {
  if (command === 'edit') emit('edit', props.message)
  if (command === 'redact') emit('redact', props.message)
}
</script>

<style scoped>
.message {
  display: flex;
  gap: 8px;
  padding: 1px 0;
  align-self: flex-start;
  max-width: min(78%, 720px);
}
.message--own {
  align-self: flex-end;
  flex-direction: row-reverse;
}
.message:not(.message--grouped) {
  margin-top: 16px;
}
.message__avatar,
.message__avatar-space {
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
}
.message__column {
  min-width: 0;
}
.message__meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 4px 5px;
  font-size: 11px;
  color: var(--muted);
}
.message--own .message__meta {
  justify-content: flex-end;
}
.message__sender {
  font-weight: 600;
  color: var(--silver);
}
.message__time {
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.message__lock {
  color: var(--gold);
  font-size: 11px;
}
.message__badge {
  font-size: 10px;
  background: var(--graphite-3);
  border-radius: 999px;
  padding: 1px 7px;
  color: var(--muted);
}
.message__row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.message--own .message__row {
  flex-direction: row-reverse;
}
.bubble {
  padding: 9px 13px;
  border-radius: 16px;
  background: var(--graphite);
  border: 1px solid var(--line);
  min-width: 44px;
  max-width: 100%;
}
.message--own .bubble {
  background: linear-gradient(135deg, var(--emerald), var(--emerald-deep));
  border-color: rgb(198 167 106 / 20%);
  color: #f4f2ec;
}
.bubble__text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.85;
  font-size: 13.5px;
}
.bubble__emote {
  color: var(--gold);
}
.bubble--muted {
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--graphite-2);
  color: var(--muted);
  font-style: italic;
  font-size: 12px;
}
.bubble--warning {
  background: #231f17;
  border-color: rgb(198 167 106 / 35%);
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.bubble__warning-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 700;
  font-size: 12px;
  color: var(--gold);
}
.bubble__warning-text {
  font-size: 12px;
  color: var(--silver);
  overflow-wrap: anywhere;
}
.bubble__warning-code {
  display: block;
  margin-top: 6px;
  color: var(--muted);
  font-size: 9px;
  overflow-wrap: anywhere;
}
.bubble__warning-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 8px;
}
.bubble__warning-link {
  color: var(--gold-soft);
  font-size: 11px;
  text-decoration: none;
}
.bubble--file {
  padding: 6px;
  background: transparent;
  border: none;
}
.message--own .bubble--file {
  background: transparent;
  border: none;
}
.file-card {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 250px;
  padding: 7px 9px;
  border-radius: 12px;
  background: var(--graphite);
  border: 1px solid var(--line);
}
.message--own .file-card {
  background: rgb(10 20 16 / 28%);
  border-color: rgb(198 167 106 / 20%);
}
.file-card__icon {
  font-size: 26px;
}
.file-card__body {
  flex: 1;
  min-width: 0;
}
.file-card__name {
  font-weight: 600;
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  direction: auto;
}
.file-card__size {
  font-size: 10px;
  color: var(--muted);
}
.message__actions {
  opacity: 0;
  transition: opacity 0.15s;
}
.message:hover .message__actions {
  opacity: 1;
}
.message__actions-btn {
  border: none;
  background: transparent;
  color: var(--gold);
  cursor: pointer;
  line-height: 1;
  padding: 4px;
  border-radius: 8px;
  display: grid;
  place-items: center;
}
.message__actions-btn:hover {
  background: rgb(198 167 106 / 12%);
}
</style>
