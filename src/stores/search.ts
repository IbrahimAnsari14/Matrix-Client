import { defineStore } from 'pinia'
import { ref } from 'vue'
import {
  getLocalSearchStats,
  initSearchIndex,
  runLocalSearch,
  type SearchHit,
  type SearchStats,
} from '../services/matrix'

export const useSearchStore = defineStore('search', () => {
  const query = ref('')
  const roomId = ref('')
  const results = ref<SearchHit[]>([])
  const total = ref(0)
  const tookMs = ref(0)
  const offset = ref(0)
  const limit = 25
  const loading = ref(false)
  const loadingMore = ref(false)
  const error = ref('')
  const indexError = ref('')
  const stats = ref<SearchStats | null>(null)
  const initialised = ref(false)
  let requestId = 0

  async function init() {
    if (initialised.value) return
    try {
      stats.value = await initSearchIndex()
      initialised.value = true
      indexError.value = ''
    } catch (e) {
      indexError.value = e instanceof Error ? e.message : 'جستجوی محلی در دسترس نیست.'
    }
  }

  async function refreshStats() {
    try {
      stats.value = await getLocalSearchStats()
    } catch {
      // Non-critical.
    }
  }

  async function run(reset = true) {
    const text = query.value.trim()
    if (!text) {
      results.value = []
      total.value = 0
      tookMs.value = 0
      offset.value = 0
      error.value = ''
      return
    }
    if (!initialised.value) await init()
    if (indexError.value) {
      error.value = indexError.value
      return
    }

    const id = ++requestId
    if (reset) {
      offset.value = 0
      results.value = []
      loading.value = true
    } else {
      loadingMore.value = true
    }
    error.value = ''
    try {
      const response = await runLocalSearch(text, {
        limit,
        offset: offset.value,
        roomId: roomId.value || null,
      })
      if (id !== requestId) return
      results.value = reset ? response.hits : [...results.value, ...response.hits]
      total.value = response.total
      tookMs.value = response.tookMs
      offset.value = results.value.length
      await refreshStats()
    } catch (e) {
      if (id === requestId) error.value = e instanceof Error ? e.message : 'جستجو ناموفق بود.'
    } finally {
      if (id === requestId) {
        loading.value = false
        loadingMore.value = false
      }
    }
  }

  async function loadMore() {
    if (loading.value || loadingMore.value || results.value.length >= total.value) return
    await run(false)
  }

  function reset() {
    query.value = ''
    roomId.value = ''
    results.value = []
    total.value = 0
    tookMs.value = 0
    offset.value = 0
    error.value = ''
  }

  function dispose() {
    reset()
    indexError.value = ''
    stats.value = null
    initialised.value = false
    requestId++
  }

  return {
    query,
    roomId,
    results,
    total,
    tookMs,
    offset,
    limit,
    loading,
    loadingMore,
    error,
    indexError,
    stats,
    initialised,
    init,
    refreshStats,
    run,
    loadMore,
    reset,
    dispose,
  }
})
