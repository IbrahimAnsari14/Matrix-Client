import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

// Tauri expects a fixed dev port and must not clear the terminal output.
export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // Large local caches must not consume inotify watchers or slow HMR.
    watch: {
      ignored: [
        '**/.cargo-home/**',
        '**/.npm-cache/**',
        '**/.chrome/**',
        '**/.e2e/**',
        '**/src-tauri/target/**',
        '**/dist/**',
      ],
    },
  },
  envPrefix: ['VITE_', 'TAURI_'],
  // The crypto WASM module must not be pre-bundled by Vite.
  optimizeDeps: {
    exclude: ['@matrix-org/matrix-sdk-crypto-wasm'],
  },
  build: {
    target: 'es2022',
    sourcemap: false, // no source maps in release: they expose code paths and can leak internals
  },
})
