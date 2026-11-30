<template>
  <div class="shell">
    <RoomsView />
    <main class="shell__main">
      <router-view />
    </main>
    <VerificationBanner />
    <OnboardingTour />
  </div>
</template>

<script setup lang="ts">
import RoomsView from '../rooms/RoomsView.vue'
import VerificationBanner from '../../components/VerificationBanner.vue'
import OnboardingTour from '../../components/OnboardingTour.vue'
</script>

<style scoped>
.shell {
  display: grid;
  grid-template-columns: 320px minmax(0, 1fr);
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  background: var(--obsidian);
}
.shell__main {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--main-bg);
}
@media (max-width: 880px) {
  .shell {
    grid-template-columns: 260px minmax(0, 1fr);
  }
}
</style>
