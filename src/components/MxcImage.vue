<template>
  <div class="mxc-image">
    <el-skeleton v-if="loading" animated :rows="3" />
    <el-image
      v-else-if="src"
      :src="src"
      :preview-src-list="[src]"
      :initial-index="0"
      fit="cover"
      class="mxc-image__img"
      :style="imageStyle"
      :alt="name"
      hide-on-click-modal
    />
    <div v-else class="mxc-image__error">
      <span aria-hidden="true">🖼️</span>
      <span>بارگذاری تصویر ناموفق بود.</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { resolveAttachmentUrl, resolveMediaUrl } from '../services/matrix/media'
import type { ChatFile } from '../services/matrix/client'

const props = withDefaults(
  defineProps<{
    mxc?: string
    file?: ChatFile | null
    name?: string
    width?: number
    height?: number
  }>(),
  { mxc: '', file: null, name: 'تصویر', width: 0, height: 0 },
)

const src = ref('')
const loading = ref(true)
let sequence = 0

const imageStyle = computed(() => {
  const width = props.width || props.file?.width || 0
  const height = props.height || props.file?.height || 0
  if (width && height) {
    const maxWidth = Math.min(360, width)
    return { width: `${maxWidth}px`, height: 'auto', maxHeight: '280px' }
  }
  return { maxWidth: '360px', maxHeight: '280px' }
})

async function load() {
  const id = ++sequence
  loading.value = true
  src.value = ''
  try {
    const file = props.file
    const url = file
      ? await resolveAttachmentUrl(file)
      : await resolveMediaUrl(props.mxc, props.width ? Math.min(props.width, 720) : 480)
    if (id === sequence) src.value = url
  } catch {
    if (id === sequence) src.value = ''
  } finally {
    if (id === sequence) loading.value = false
  }
}

watch(
  () => [props.mxc, props.file?.url, props.file?.encryptedFile?.hashes.sha256],
  () => void load(),
  { immediate: true },
)
</script>

<style scoped>
.mxc-image__img {
  border-radius: 12px;
  cursor: zoom-in;
  display: block;
  border: 1px solid var(--line);
}
.mxc-image__error {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--silver);
  background: var(--graphite-2);
  padding: 12px;
  border-radius: 12px;
}
</style>
