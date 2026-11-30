import { defineStore } from 'pinia'
import { ref } from 'vue'
import {
  acceptVerification,
  cancelVerification,
  confirmEmoji,
  dismissVerification,
  onVerificationChange,
  rejectEmoji,
  requestVerification,
  startEmojiVerification,
  type VerificationState,
} from '../services/matrix'

export const useVerificationStore = defineStore('verification', () => {
  const current = ref<VerificationState | null>(null)
  const busy = ref(false)
  const error = ref('')
  let unsubscribe: (() => void) | null = null

  function init() {
    if (unsubscribe) return
    unsubscribe = onVerificationChange((state) => {
      current.value = state
    })
  }

  function dispose() {
    unsubscribe?.()
    unsubscribe = null
    current.value = null
  }

  async function run(fn: () => Promise<void> | void) {
    busy.value = true
    error.value = ''
    try {
      await fn()
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'عملیات تأیید ناموفق بود.'
    } finally {
      busy.value = false
    }
  }

  const request = (deviceId?: string) => run(() => requestVerification(deviceId))
  const accept = () => run(acceptVerification)
  const startEmoji = () => run(startEmojiVerification)
  const confirm = () => run(confirmEmoji)
  const cancel = () => run(cancelVerification)
  const dismiss = () => {
    dismissVerification()
    error.value = ''
  }
  const mismatch = () => {
    rejectEmoji()
    error.value = 'ایموجی‌ها یکسان نبودند. تأیید لغو شد. اگر شما آغازگر نبودید، مراقب باشید.'
  }

  return {
    current,
    busy,
    error,
    init,
    dispose,
    request,
    accept,
    startEmoji,
    confirm,
    cancel,
    dismiss,
    mismatch,
  }
})
