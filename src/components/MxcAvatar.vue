<template>
  <div
    class="mxc-avatar"
    :style="{ width: `${size}px`, height: `${size}px`, background: color }"
    :title="name"
  >
    <img v-if="src" :src="src" alt="" @error="src = ''" />
    <span v-else class="mxc-avatar__initials">{{ text }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { resolveMediaUrl } from '../services/matrix'
import { colorForName, initials } from '../services/matrix/util'

const props = withDefaults(
  defineProps<{
    mxc?: string | null
    name?: string
    size?: number
  }>(),
  { mxc: null, name: '', size: 40 },
)

const src = ref('')
const text = computed(() => initials(props.name || '?', '?'))
const color = computed(() => colorForName(props.name || props.mxc || 'matrix'))
let sequence = 0

watch(
  () => [props.mxc, props.size] as const,
  async () => {
    const id = ++sequence
    src.value = ''
    if (!props.mxc) return
    try {
      const url = await resolveMediaUrl(props.mxc, props.size, props.size)
      if (id === sequence) src.value = url
    } catch {
      if (id === sequence) src.value = ''
    }
  },
  { immediate: true },
)
</script>

<style scoped>
.mxc-avatar {
  border-radius: 12px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  color: var(--platinum);
  font-weight: 700;
  user-select: none;
  border: 1px solid rgb(198 167 106 / 18%);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 6%);
}
.mxc-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.mxc-avatar__initials {
  font-size: 0.9em;
  line-height: 1;
}
</style>
