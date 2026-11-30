import { createRouter, createWebHashHistory, type RouteLocationNormalized } from 'vue-router'
import { restoreSession, type LoginResult } from '../services/matrix'
import { useSessionStore } from '../stores/session'

// Hash history is used because Tauri serves the app from a custom protocol.
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('@/features/auth/LoginView.vue'),
    },
    {
      path: '/',
      component: () => import('@/features/layout/MainLayout.vue'),
      meta: { requiresAuth: true },
      children: [
        {
          path: '',
          name: 'home',
          component: () => import('@/features/rooms/WelcomeView.vue'),
        },
        {
          path: 'rooms/:roomId',
          name: 'room',
          component: () => import('@/features/rooms/RoomView.vue'),
        },
        {
          path: 'search',
          name: 'search',
          component: () => import('@/features/search/SearchView.vue'),
        },
        {
          path: 'security',
          name: 'security',
          component: () => import('@/features/security/RecoveryView.vue'),
        },
        {
          path: 'settings',
          name: 'settings',
          component: () => import('@/features/settings/SettingsView.vue'),
        },
      ],
    },
    // Backwards-compatible redirect for the old route.
    { path: '/recovery', redirect: '/security' },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

let restorePromise: Promise<LoginResult | null> | null = null

router.beforeEach(async (to: RouteLocationNormalized) => {
  const session = useSessionStore()

  // After an app restart the store is empty. Restore the session from the OS
  // keychain. The promise is cached only while the navigation is in flight, so
  // a logout followed by a navigation cannot resurrect the old session.
  if (!session.isLoggedIn && to.meta.requiresAuth) {
    session.restoring = true
    try {
      const attempt = restorePromise ?? (restorePromise = restoreSession().catch(() => null))
      const restored = await attempt
      if (restorePromise === attempt) restorePromise = null
      if (restored) session.setSession(restored)
    } finally {
      session.restoring = false
    }
  }

  if (to.meta.requiresAuth && !session.isLoggedIn) {
    return { name: 'login', query: to.fullPath !== '/' ? { redirect: to.fullPath } : undefined }
  }
  if (to.name === 'login' && session.isLoggedIn) return { name: 'home' }
  return true
})

export default router
