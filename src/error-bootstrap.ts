// Last-resort visibility for module/runtime errors in the desktop WebView.
// Without this, a failure before Vue mounts leaves a silent blank window.
function showFatal(message: string, detail?: unknown) {
  try {
    document.title = `Matrix Desktop — خطا`
    const root = document.getElementById('app') || document.body
    const box = document.createElement('pre')
    box.dir = 'ltr'
    box.style.cssText =
      'margin:24px;padding:18px;border:1px solid #6b3b3b;border-radius:12px;' +
      'background:#1b1414;color:#f2d7d7;white-space:pre-wrap;font:12px/1.7 monospace;'
    box.textContent = `Matrix Desktop failed to start\n\n${message}\n\n${detail ? String(detail) : ''}`
    root.replaceChildren(box)
  } catch {
    // Nothing else to do.
  }
}

window.addEventListener('error', (event) => {
  showFatal(event.message || 'unknown error', event.error)
})
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason
  showFatal(reason instanceof Error ? reason.message : 'unhandled promise rejection', reason)
})
