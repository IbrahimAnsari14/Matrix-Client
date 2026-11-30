<template>
  <transition name="verify-slide">
    <div v-if="state && route.name !== 'security'" class="verify" role="status">
      <div class="verify__head">
        <strong>تأیید دستگاه</strong>
        <button class="verify__close" type="button" aria-label="بستن" @click="store.dismiss">
          ×
        </button>
      </div>

      <p v-if="state.stage === 'incoming'" class="verify__text">
        دستگاه دیگری از حساب شما می‌خواهد این دستگاه را تأیید کند.
        <span v-if="state.otherDeviceId" class="verify__device">({{ state.otherDeviceId }})</span>
      </p>

      <p v-else-if="state.stage === 'waiting' || state.stage === 'started'" class="verify__text">
        در انتظار پاسخ دستگاه دیگر… این پنجره را باز نگه دارید.
      </p>

      <template v-else-if="state.stage === 'ready'">
        <p class="verify__text">اتصال برقرار شد. ایموجی‌ها را مقایسه کنید.</p>
        <el-button type="primary" :loading="store.busy" @click="store.startEmoji">
          نمایش ایموجی‌ها
        </el-button>
      </template>

      <template v-else-if="state.stage === 'sas'">
        <p class="verify__text">
          این ایموجی‌ها باید دقیقاً با دستگاه دیگر یکسان باشند (ترتیب مهم است):
        </p>
        <div class="verify__emoji">
          <span v-for="(item, index) in state.emoji" :key="index" class="verify__emoji-item">
            <span class="verify__emoji-symbol">{{ item.symbol }}</span>
            <span class="verify__emoji-name" dir="ltr">{{ item.name }}</span>
          </span>
        </div>
        <div class="verify__actions">
          <el-button type="success" :loading="store.busy" @click="store.confirm">یکسان هستند</el-button>
          <el-button type="danger" plain @click="store.mismatch">یکسان نیستند</el-button>
        </div>
      </template>

      <template v-else-if="state.stage === 'done'">
        <p class="verify__text verify__text--success">دستگاه با موفقیت تأیید و امضا شد.</p>
        <el-button type="success" plain @click="store.dismiss">بستن</el-button>
      </template>

      <template v-else-if="state.stage === 'cancelled'">
        <p class="verify__text verify__text--danger">
          تأیید لغو شد. اگر شما آغازگر نبودید، این درخواست را نپذیرید.
        </p>
        <el-button plain @click="store.dismiss">بستن</el-button>
      </template>

      <div v-if="state.stage === 'incoming'" class="verify__actions">
        <el-button type="primary" :loading="store.busy" @click="store.accept">پذیرفتن</el-button>
        <el-button plain @click="store.cancel">رد کردن</el-button>
      </div>
      <div v-else-if="state.stage === 'waiting' || state.stage === 'started'" class="verify__actions">
        <el-button plain @click="store.cancel">لغو</el-button>
      </div>

      <p v-if="state.error || store.error" class="verify__error">{{ state.error || store.error }}</p>
    </div>
  </transition>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { useVerificationStore } from '../stores/verification'

const route = useRoute()
const store = useVerificationStore()
const state = computed(() => store.current)

onMounted(() => store.init())
</script>

<style scoped>
.verify {
  position: fixed;
  inset-inline-end: 20px;
  bottom: 20px;
  width: min(370px, calc(100vw - 40px));
  background: linear-gradient(160deg, var(--graphite), var(--graphite-2));
  border: 1px solid rgb(198 167 106 / 30%);
  border-radius: 18px;
  padding: 15px;
  box-shadow: 0 20px 60px rgb(0 0 0 / 55%);
  z-index: 3000;
  direction: rtl;
}
.verify__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  color: var(--platinum);
}
.verify__close {
  border: none;
  background: transparent;
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
  color: var(--muted);
}
.verify__text {
  margin: 0 0 10px;
  font-size: 12px;
  line-height: 1.9;
  color: var(--silver);
}
.verify__text--success {
  color: #8fd0ac;
}
.verify__text--danger {
  color: #e39a9a;
}
.verify__device {
  direction: ltr;
  font-size: 10px;
  color: var(--muted);
}
.verify__emoji {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  margin: 8px 0 12px;
}
.verify__emoji-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  background: var(--el-fill-color-light);
  border-radius: 10px;
  padding: 6px 2px;
}
.verify__emoji-symbol {
  font-size: 26px;
  line-height: 1.1;
}
.verify__emoji-name {
  font-size: 9px;
  color: var(--el-text-color-secondary);
  text-align: center;
}
.verify__actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.verify__error {
  margin: 10px 0 0;
  font-size: 12px;
  color: var(--el-color-danger);
}
.verify-slide-enter-active,
.verify-slide-leave-active {
  transition: all 0.2s ease;
}
.verify-slide-enter-from,
.verify-slide-leave-to {
  opacity: 0;
  transform: translateY(12px);
}
</style>
