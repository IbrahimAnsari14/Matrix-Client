<template>
  <el-config-provider :locale="fa" :direction="'rtl'">
    <router-view />
  </el-config-provider>
</template>

<script setup lang="ts">
import { ElConfigProvider } from 'element-plus'
import fa from 'element-plus/es/locale/lang/fa'
</script>

<style>
/* Main global styles live in src/styles.css. This block also keeps stale
   dev-client HMR URLs for App.vue's style module valid. */
#app {
  height: 100%;
}
</style>
