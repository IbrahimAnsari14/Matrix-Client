<template>
  <div class="settings">
    <header class="settings__head">
      <el-button
        text
        circle
        class="settings__back"
        aria-label="بازگشت"
        title="بازگشت"
        @click="router.push({ name: 'home' })"
      >
        <el-icon><ArrowRight /></el-icon>
      </el-button>
      <div class="settings__title">
        <h1>تنظیمات</h1>
        <p>پروفایل، اعلان‌ها و اطلاعات حساب</p>
      </div>
      <el-button text circle aria-label="بارگذاری دوبارهٔ پروفایل" title="بارگذاری دوبارهٔ پروفایل" :loading="loading" @click="loadProfile">
        <el-icon><Refresh /></el-icon>
      </el-button>
    </header>

    <el-alert v-if="error" type="error" show-icon :closable="false" :title="error" class="settings__alert" />

    <el-tabs v-model="tab" class="premium-tabs">
      <el-tab-pane name="profile">
        <template #label>
          <span class="tab-label"><el-icon><User /></el-icon> پروفایل</span>
        </template>

        <div class="panel">
          <div class="avatar-editor">
            <MxcAvatar :mxc="avatarMxc" :name="displayName || session.userId || ''" :size="88" />
            <div class="avatar-editor__body">
              <strong>تصویر پروفایل</strong>
              <p>تصویر شما برای همه‌ی افرادی که با آن‌ها گفتگو می‌کنید نمایش داده می‌شود.</p>
              <div class="avatar-editor__actions">
                <el-button :loading="uploading" @click="fileInput?.click()">
                  <el-icon><Camera /></el-icon>
                  انتخاب تصویر
                </el-button>
                <el-button v-if="avatarMxc" text type="danger" :loading="removingAvatar" @click="removeAvatar">
                  حذف تصویر
                </el-button>
              </div>
              <input ref="fileInput" type="file" accept="image/*" class="hidden-input" @change="onAvatarFile" />
            </div>
          </div>

          <el-divider />

          <div class="field">
            <label>نام نمایشی</label>
            <p class="field__hint">این نام در گفتگوها و فهرست اعضا دیده می‌شود.</p>
            <div class="field__row">
              <el-input v-model="displayName" maxlength="100" placeholder="نام نمایشی" />
              <el-button type="primary" :loading="savingName" :disabled="!displayName.trim()" @click="saveName">
                ذخیره
              </el-button>
            </div>
          </div>

          <el-divider />

          <el-descriptions :column="1" border>
            <el-descriptions-item label="شناسه‌ی کاربر">
              <code dir="ltr">{{ session.userId }}</code>
            </el-descriptions-item>
            <el-descriptions-item label="هوم‌سرور">
              <code dir="ltr">{{ session.homeserver }}</code>
            </el-descriptions-item>
            <el-descriptions-item label="شناسه‌ی دستگاه">
              <code dir="ltr">{{ session.deviceId }}</code>
            </el-descriptions-item>
          </el-descriptions>

          <div class="panel__actions">
            <el-button @click="router.push({ name: 'security' })">
              <el-icon><Lock /></el-icon>
              امنیت و کلید بازیابی
            </el-button>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane name="notifications">
        <template #label>
          <span class="tab-label"><el-icon><Bell /></el-icon> اعلان‌ها</span>
        </template>

        <div class="panel">
          <div class="toggle-row">
            <div>
              <strong>اعلان پیام‌های جدید</strong>
              <p>وقتی برنامه در پس‌زمینه است، پیام جدید را نشان بده.</p>
            </div>
            <el-switch v-model="notificationEnabled" @change="onNotificationToggle" />
          </div>

          <div class="toggle-row">
            <div>
              <strong>نمایش متن پیام در اعلان</strong>
              <p>اگر خاموش باشد فقط نام فرستنده و «پیام جدید» نمایش داده می‌شود.</p>
            </div>
            <el-switch v-model="previewEnabled" @change="onPreviewToggle" />
          </div>

          <el-alert
            :type="notificationsGranted ? 'success' : 'info'"
            show-icon
            :closable="false"
            :title="notificationsGranted ? 'دسترسی اعلان‌ها فعال است.' : 'برای دریافت اعلان‌ها، دسترسی سیستم را فعال کنید.'"
          />

          <div class="panel__actions">
            <el-button :loading="requesting" @click="requestPermission">درخواست دسترسی اعلان</el-button>
            <el-button :disabled="!notificationsGranted" @click="sendTestNotification">ارسال اعلان آزمایشی</el-button>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane name="about">
        <template #label>
          <span class="tab-label"><el-icon><InfoFilled /></el-icon> درباره</span>
        </template>
        <div class="panel about">
          <div class="about__logo">M</div>
          <h2>Matrix Desktop</h2>
          <p>
            یک کلاینت دسکتاپ سبک برای Matrix با رمزنگاری سرتاسری، جستجوی محلی فارسی،
            پیام صوتی و اعلان‌های پس‌زمینه.
          </p>
          <el-descriptions :column="1" border>
            <el-descriptions-item label="نسخه">۰.۱.۰</el-descriptions-item>
            <el-descriptions-item label="پشتیبانی فارسی">RTL و نرمال‌سازی جستجو</el-descriptions-item>
            <el-descriptions-item label="هوم‌سرور">Synapse</el-descriptions-item>
          </el-descriptions>
        </div>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import {
  ArrowRight,
  Bell,
  Camera,
  InfoFilled,
  Lock,
  Refresh,
  User,
} from '@element-plus/icons-vue'
import MxcAvatar from '../../components/MxcAvatar.vue'
import {
  getOwnProfile,
  removeOwnAvatar,
  updateDisplayName,
  uploadOwnAvatar,
} from '../../services/matrix'
import {
  notificationsGranted,
  notificationsEnabled,
  notificationsPreview,
  requestNotificationsPermission,
  sendTestNotification,
  setNotificationPreview,
  setNotificationsEnabled,
} from '../../services/matrix/notifications'
import { useSessionStore } from '../../stores/session'

const router = useRouter()
const session = useSessionStore()

const tab = ref('profile')
const loading = ref(false)
const error = ref('')
const displayName = ref('')
const avatarMxc = ref<string | null>(null)
const savingName = ref(false)
const uploading = ref(false)
const removingAvatar = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

const notificationEnabled = ref(notificationsEnabled.value)
const previewEnabled = ref(notificationsPreview.value)
const requesting = ref(false)

async function loadProfile() {
  loading.value = true
  error.value = ''
  try {
    const profile = await getOwnProfile()
    displayName.value = profile.displayName
    avatarMxc.value = profile.avatarMxc
    session.setProfile(profile)
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'خواندن پروفایل ناموفق بود.'
  } finally {
    loading.value = false
  }
}

onMounted(loadProfile)

async function saveName() {
  const value = displayName.value.trim()
  if (!value) return
  savingName.value = true
  try {
    await updateDisplayName(value)
    session.setProfile({ displayName: value, avatarMxc: avatarMxc.value })
    ElMessage.success('نام نمایشی ذخیره شد.')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'ذخیره‌ی نام ناموفق بود.')
  } finally {
    savingName.value = false
  }
}

async function onAvatarFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  uploading.value = true
  try {
    const mxc = await uploadOwnAvatar(file)
    avatarMxc.value = mxc
    session.setProfile({ displayName: displayName.value, avatarMxc: mxc })
    ElMessage.success('تصویر پروفایل به‌روزرسانی شد.')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'بارگذاری تصویر ناموفق بود.')
  } finally {
    uploading.value = false
  }
}

async function removeAvatar() {
  removingAvatar.value = true
  try {
    await removeOwnAvatar()
    avatarMxc.value = null
    session.setProfile({ displayName: displayName.value, avatarMxc: null })
    ElMessage.success('تصویر پروفایل حذف شد.')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'حذف تصویر ناموفق بود.')
  } finally {
    removingAvatar.value = false
  }
}

function onNotificationToggle(value: boolean) {
  setNotificationsEnabled(value)
  if (value) void requestPermission()
}

function onPreviewToggle(value: boolean) {
  setNotificationPreview(value)
}

async function requestPermission() {
  requesting.value = true
  try {
    const granted = await requestNotificationsPermission()
    if (granted) ElMessage.success('دسترسی اعلان‌ها فعال شد.')
    else ElMessage.warning('دسترسی اعلان داده نشد. در تنظیمات سیستم اجازه بدهید.')
  } finally {
    requesting.value = false
  }
}
</script>

<style scoped>
.settings {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 24px clamp(16px, 4vw, 52px) 48px;
  background:
    radial-gradient(900px 500px at 50% 0%, rgb(36 74 60 / 8%), transparent 65%),
    var(--main-bg);
}
.settings__head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 18px;
}
.settings__back {
  color: var(--gold);
  border: 1px solid rgb(198 167 106 / 22%);
}
.settings__title {
  flex: 1;
}
.settings__title h1 {
  margin: 0 0 3px;
  font-size: 22px;
  font-weight: 800;
}
.settings__title p {
  margin: 0;
  color: var(--muted);
  font-size: 11px;
}
.settings__alert {
  margin-bottom: 12px;
  max-width: 880px;
}
.tab-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.tab-label .el-icon {
  color: var(--gold);
}
.panel {
  max-width: 780px;
  background: var(--graphite);
  border: 1px solid var(--line);
  border-radius: 16px;
  padding: 20px;
}
.avatar-editor {
  display: flex;
  gap: 18px;
  align-items: flex-start;
}
.avatar-editor__body {
  flex: 1;
}
.avatar-editor__body strong {
  color: var(--platinum);
  font-size: 14px;
}
.avatar-editor__body p {
  margin: 4px 0 12px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.9;
}
.avatar-editor__actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.hidden-input {
  display: none;
}
.field label {
  font-size: 12px;
  font-weight: 700;
  color: var(--silver);
}
.field__hint {
  margin: 3px 0 8px;
  font-size: 10px;
  color: var(--muted);
}
.field__row {
  display: flex;
  gap: 8px;
  max-width: 520px;
}
.field__row :deep(.el-input) {
  flex: 1;
}
.toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 12px 0;
  border-bottom: 1px solid var(--line);
}
.toggle-row strong {
  display: block;
  color: var(--platinum);
  font-size: 13px;
}
.toggle-row p {
  margin: 3px 0 0;
  color: var(--muted);
  font-size: 10px;
  line-height: 1.8;
}
.toggle-row + .el-alert {
  margin-top: 16px;
}
.panel__actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 18px;
}
.about {
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.about__logo {
  width: 64px;
  height: 64px;
  border-radius: 20px;
  display: grid;
  place-items: center;
  font-size: 28px;
  font-weight: 800;
  color: var(--gold);
  background: linear-gradient(145deg, #1d3d30, #0d1b16);
  border: 1px solid rgb(198 167 106 / 40%);
  margin-bottom: 12px;
}
.about h2 {
  margin: 0 0 6px;
}
.about p {
  color: var(--muted);
  font-size: 12px;
  line-height: 2;
  max-width: 520px;
}
.about :deep(.el-descriptions) {
  width: 100%;
  margin-top: 12px;
}
</style>
