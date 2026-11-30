<template>
  <el-tour
    v-model="open"
    :mask="true"
    :show-close="true"
    :close-on-press-escape="true"
    @finish="finish"
    @close="finish"
  >
    <!-- Element Plus renders tour steps only from <el-tour-step> children. The
         old `:steps` prop does not exist in this version, which left the tour
         showing an empty card with a stray close button. -->
    <el-tour-step
      v-for="step in steps"
      :key="step.target"
      :target="step.target"
      :title="step.title"
      :description="step.description"
      :placement="step.placement"
    />
  </el-tour>
</template>

<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from 'vue'

const STORAGE_KEY = 'matrix-desktop-tour-v1'
const open = ref(false)

const steps = [
  {
    target: '#tour-search',
    title: 'جستجوی پیام‌ها',
    description:
      'اینجا می‌توانید در پیام‌های همین دستگاه جستجو کنید. جستجو فارسی‌فهم است؛ «ی/ي»، «ک/ك» و نیم‌فاصله را یکسان می‌بیند.',
    placement: 'bottom' as const,
  },
  {
    target: '#tour-rooms',
    title: 'گفتگوهای شما',
    description:
      'اتاق‌ها و گفتگوهای مستقیم اینجا هستند. با کلیک روی هرکدام باز می‌شود. پیام‌های خوانده‌نشده با نشان سبز مشخص می‌شوند.',
    placement: 'bottom' as const,
  },
  {
    target: '#tour-profile',
    title: 'حساب و امنیت',
    description:
      'با کلیک روی تصویر حساب، به «امنیت و رمزنگاری» می‌روید. کلید بازیابی و تأیید دستگاه را همان‌جا مدیریت کنید.',
    placement: 'bottom-start' as const,
  },
]

let timer: ReturnType<typeof setTimeout> | null = null

function markSeen() {
  try {
    localStorage.setItem(STORAGE_KEY, '1')
  } catch {
    // localStorage is optional; the tour simply runs again next time.
  }
}

function finish() {
  open.value = false
  markSeen()
}

function start(manual = false) {
  if (!manual) {
    try {
      if (localStorage.getItem(STORAGE_KEY)) return
    } catch {
      // Show once when storage is unavailable.
    }
  }
  timer = setTimeout(() => {
    open.value = true
  }, 500)
}

function onManualStart() {
  open.value = false
  start(true)
}

onMounted(async () => {
  await nextTick()
  start()
  window.addEventListener('matrix-desktop:start-tour', onManualStart)
})

onUnmounted(() => {
  if (timer) clearTimeout(timer)
  window.removeEventListener('matrix-desktop:start-tour', onManualStart)
})
</script>
