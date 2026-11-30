import { defineStore } from 'pinia'

// Session state only. Tokens are NOT stored here (no localStorage, no persisted
// state). They live in the OS keychain through services/secrets.ts.
export const useSessionStore = defineStore('session', {
  state: () => ({
    userId: null as string | null,
    deviceId: null as string | null,
    homeserver: null as string | null,
    displayName: null as string | null,
    avatarMxc: null as string | null,
    isLoggedIn: false,
    restoring: false,
  }),
  actions: {
    setSession(payload: { userId: string; deviceId: string; homeserver: string }) {
      this.userId = payload.userId
      this.deviceId = payload.deviceId
      this.homeserver = payload.homeserver
      this.isLoggedIn = true
    },
    setProfile(payload: { displayName: string; avatarMxc: string | null }) {
      this.displayName = payload.displayName || null
      this.avatarMxc = payload.avatarMxc
    },
    clear() {
      this.userId = null
      this.deviceId = null
      this.homeserver = null
      this.displayName = null
      this.avatarMxc = null
      this.isLoggedIn = false
      this.restoring = false
    },
  },
})
