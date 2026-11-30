<template>
  <div class="audio-player" :class="{ 'audio-player--own': own }">
    <button
      type="button"
      class="audio-player__play"
      :disabled="loading || !src"
      :aria-label="playing ? 'توقف' : 'پخش پیام صوتی'"
      @click="toggle"
    >
      <span v-if="loading" class="audio-player__spinner"></span>
      <el-icon v-else><VideoPause v-if="playing" /><VideoPlay v-else /></el-icon>
    </button>

    <div class="audio-player__body">
      <div class="audio-player__top">
        <span class="audio-player__label">
          <span class="audio-player__wave" :class="{ 'audio-player__wave--on': playing }" aria-hidden="true">
            <i></i><i></i><i></i><i></i><i></i>
          </span>
          پیام صوتی
        </span>
        <span class="audio-player__time">{{ timeLabel }}</span>
      </div>
      <el-slider
        v-model="progress"
        :max="100"
        :step="1"
        :show-tooltip="false"
        size="small"
        :disabled="loading || !src"
        @change="seek"
      />
      <audio
        ref="audioEl"
        :src="src"
        preload="metadata"
        @timeupdate="onTime"
        @loadedmetadata="onLoaded"
        @ended="onEnded"
        @error="onError"
      ></audio>
      <div v-if="error" class="audio-player__error">{{ error }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { VideoPause, VideoPlay } from '@element-plus/icons-vue'
import type { ChatFile } from '../services/matrix/client'
import { resolveAttachmentUrl } from '../services/matrix/media'
import { formatDuration } from '../composables/useVoiceRecorder'

const props = defineProps<{
  file: ChatFile
  own?: boolean
}>()

const audioEl = ref<HTMLAudioElement | null>(null)
const src = ref('')
const loading = ref(true)
const playing = ref(false)
const error = ref('')
const currentTime = ref(0)
const audioDuration = ref(0)
const progress = ref(0)

const totalMs = computed(() => props.file.duration || Math.round(audioDuration.value * 1000))
const timeLabel = computed(
  () => `${formatDuration(currentTime.value * 1000)} / ${formatDuration(totalMs.value)}`,
)

let loadSequence = 0

async function load() {
  const sequence = ++loadSequence
  loading.value = true
  error.value = ''
  src.value = ''
  try {
    const url = await resolveAttachmentUrl(props.file)
    if (sequence === loadSequence) src.value = url
  } catch (e) {
    if (sequence === loadSequence) {
      const detail = e instanceof Error && e.message ? ` (${e.message})` : ''
      error.value = `پخش پیام صوتی ناموفق بود.${detail}`
    }
  } finally {
    if (sequence === loadSequence) loading.value = false
  }
}

watch(
  () => [props.file.url, props.file.encryptedFile?.hashes.sha256, props.file.mimetype],
  () => void load(),
  { immediate: true },
)

function onLoaded() {
  const audio = audioEl.value
  if (!audio) return
  audioDuration.value = Number.isFinite(audio.duration) ? audio.duration : 0
}

function onTime() {
  const audio = audioEl.value
  if (!audio) return
  currentTime.value = audio.currentTime
  const duration = totalMs.value / 1000
  progress.value = duration > 0 ? Math.min(100, (audio.currentTime / duration) * 100) : 0
}

function onEnded() {
  playing.value = false
  progress.value = 0
  currentTime.value = 0
}

function onError() {
  loading.value = false
  playing.value = false
  if (src.value) {
    const code = audioEl.value?.error?.code
    error.value = code
      ? `این پیام صوتی در این سیستم قابل پخش نیست (کد ${code}).`
      : 'این پیام صوتی در این سیستم قابل پخش نیست.'
  }
}

async function toggle() {
  const audio = audioEl.value
  if (!audio || !src.value) return
  if (playing.value) {
    audio.pause()
    playing.value = false
    return
  }
  try {
    await audio.play()
    playing.value = true
  } catch {
    error.value = 'پخش صدا آغاز نشد.'
  }
}

function seek(value: number | number[]) {
  const audio = audioEl.value
  const percent = Array.isArray(value) ? value[0] : value
  if (!audio || !totalMs.value) return
  audio.currentTime = (percent / 100) * (totalMs.value / 1000)
  currentTime.value = audio.currentTime
}

onUnmounted(() => {
  audioEl.value?.pause()
})
</script>

<style scoped>
.audio-player {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: min(320px, 54vw);
  max-width: 420px;
  padding: 8px 10px;
  border-radius: 14px;
  background: var(--graphite);
  border: 1px solid var(--line);
}
.audio-player--own {
  background: var(--emerald);
  border-color: rgb(198 167 106 / 22%);
}
.audio-player__play {
  width: 38px;
  height: 38px;
  flex: 0 0 38px;
  border-radius: 50%;
  border: 1px solid rgb(198 167 106 / 45%);
  background: linear-gradient(145deg, #2b5647, #1d3b30);
  color: var(--gold);
  display: grid;
  place-items: center;
  cursor: pointer;
  transition: transform 0.15s, box-shadow 0.15s;
}
.audio-player__play:hover:not(:disabled) {
  transform: scale(1.04);
  box-shadow: 0 0 0 3px rgb(198 167 106 / 12%);
}
.audio-player__play:disabled {
  opacity: 0.55;
  cursor: default;
}
.audio-player__spinner {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 2px solid rgb(198 167 106 / 25%);
  border-top-color: var(--gold);
  animation: spin 0.8s linear infinite;
}
.audio-player__body {
  flex: 1;
  min-width: 0;
}
.audio-player__top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: var(--silver);
}
.audio-player__label {
  display: flex;
  align-items: center;
  gap: 6px;
}
.audio-player__time {
  font-variant-numeric: tabular-nums;
  direction: ltr;
}
.audio-player__wave {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  height: 12px;
}
.audio-player__wave i {
  width: 2px;
  height: 4px;
  background: var(--gold);
  border-radius: 2px;
  opacity: 0.55;
}
.audio-player__wave i:nth-child(2) {
  height: 8px;
}
.audio-player__wave i:nth-child(3) {
  height: 12px;
}
.audio-player__wave i:nth-child(4) {
  height: 7px;
}
.audio-player__wave--on i {
  animation: wave 0.8s ease-in-out infinite alternate;
}
.audio-player__wave--on i:nth-child(2) {
  animation-delay: 0.12s;
}
.audio-player__wave--on i:nth-child(3) {
  animation-delay: 0.24s;
}
.audio-player__wave--on i:nth-child(4) {
  animation-delay: 0.36s;
}
.audio-player :deep(.el-slider) {
  --el-slider-height: 3px;
  --el-slider-button-size: 10px;
  margin: 2px 0 0;
}
.audio-player :deep(.el-slider__runway) {
  background: rgb(255 255 255 / 10%);
}
.audio-player :deep(.el-slider__bar) {
  background: var(--gold);
}
.audio-player :deep(.el-slider__button) {
  border-color: var(--gold);
  background: var(--gold);
}
.audio-player__error {
  font-size: 10px;
  color: var(--el-color-danger);
  margin-top: 2px;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@keyframes wave {
  from {
    transform: scaleY(0.6);
  }
  to {
    transform: scaleY(1.15);
  }
}
</style>
