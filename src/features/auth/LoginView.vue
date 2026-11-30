<template>
  <div class="login">
    <div class="login__backdrop" aria-hidden="true"></div>
    <div class="login__panel">
      <div class="login__brand">
        <div class="login__logo">M</div>
        <div>
          <p class="login__eyebrow">SECURE MESSENGER</p>
          <h1>Matrix Desktop</h1>
          <p class="login__subtitle">پیام‌رسان امن، رمزنگاری سرتاسری، فارسی و راست‌به‌چپ</p>
        </div>
      </div>

      <el-form class="login__form" label-position="top" @submit.prevent="submit">
        <el-form-item label="آدرس هوم‌سرور">
          <el-input
            v-model="homeserver"
            dir="ltr"
            placeholder="https://matrix.example.org"
            autocomplete="url"
            :disabled="loading"
          />
          <div class="login__hint">
            اگر فقط دامنه را وارد کنید، آدرس از <code dir="ltr">/.well-known/matrix/client</code> پیدا می‌شود.
          </div>
        </el-form-item>

        <el-form-item label="نام کاربری یا شناسه‌ی کامل">
          <el-input
            v-model="username"
            dir="ltr"
            placeholder="@user:example.org"
            autocomplete="username"
            :disabled="loading"
          />
        </el-form-item>

        <el-form-item label="گذرواژه">
          <el-input
            v-model="password"
            type="password"
            autocomplete="current-password"
            show-password
            :disabled="loading"
            @keydown.enter.prevent="submit"
          />
        </el-form-item>

        <el-alert
          v-if="error"
          type="error"
          :title="error"
          show-icon
          :closable="false"
          class="login__alert"
        />

        <el-button
          class="login__submit"
          type="primary"
          size="large"
          native-type="submit"
          :loading="loading"
          :disabled="!homeserver || !username || !password"
        >
          ورود به حساب
        </el-button>
      </el-form>

      <div class="login__security">
        <el-icon><Lock /></el-icon>
        <p>
          توکن ورود و کلید رمزنگاری فقط در keychain سیستم‌عامل ذخیره می‌شوند؛ در
          <code dir="ltr">localStorage</code> یا پایگاه‌داده‌ی بدون رمز ذخیره نمی‌شوند.
        </p>
      </div>

      <el-collapse class="login__help">
        <el-collapse-item title="اگر ورود ناموفق بود چه کنم؟" name="help">
          <ul>
            <li>برای Synapse محلی، آدرس معمولاً <code dir="ltr">http://localhost:8008</code> است.</li>
            <li>برای سرورهای اینترنتی فقط HTTPS پذیرفته می‌شود.</li>
            <li>اگر حساب شما با SSO/MAS وارد می‌شود، ورود با گذرواژه ممکن است غیرفعال باشد.</li>
            <li>خطای «نشست منقضی شده» یعنی توکن ذخیره‌شده دیگر معتبر نیست؛ دوباره وارد شوید.</li>
          </ul>
        </el-collapse-item>
      </el-collapse>
    </div>

    <footer class="login__footer">
      <span class="login__dot"></span>
      <span>رمزنگاری سرتاسری</span>
      <span class="login__dot"></span>
      <span>ساخته‌شده برای Synapse</span>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Lock } from '@element-plus/icons-vue'
import { loginWithPassword } from '../../services/matrix'
import { useSessionStore } from '../../stores/session'

const router = useRouter()
const route = useRoute()
const session = useSessionStore()

const homeserver = ref('http://localhost:8008')
const username = ref('')
const password = ref('')
const loading = ref(false)
const error = ref('')

async function submit() {
  if (loading.value) return
  if (!homeserver.value || !username.value || !password.value) return
  loading.value = true
  error.value = ''
  try {
    const result = await loginWithPassword(homeserver.value, username.value, password.value)
    session.setSession(result)
    password.value = ''
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : ''
    // Only internal paths are accepted; never redirect to an external URL.
    if (redirect.startsWith('/') && !redirect.startsWith('//')) {
      await router.replace(redirect)
    } else {
      await router.replace({ name: 'home' })
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'ورود ناموفق بود.'
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.login {
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 26px;
  position: relative;
  overflow: hidden;
  background:
    radial-gradient(900px 600px at 80% 10%, rgb(36 74 60 / 30%), transparent 62%),
    radial-gradient(700px 500px at 10% 90%, rgb(198 167 106 / 7%), transparent 58%),
    var(--obsidian);
}
.login__backdrop {
  position: absolute;
  inset: -20%;
  background:
    radial-gradient(circle at 25% 25%, rgb(198 167 106 / 5%), transparent 35%),
    radial-gradient(circle at 70% 60%, rgb(36 74 60 / 18%), transparent 38%);
  filter: blur(10px);
  pointer-events: none;
}
.login__panel {
  position: relative;
  width: min(450px, 100%);
  background: linear-gradient(160deg, rgb(37 42 41 / 92%), rgb(16 19 21 / 96%));
  backdrop-filter: blur(14px);
  border: 1px solid rgb(198 167 106 / 22%);
  border-radius: 24px;
  padding: 30px;
  box-shadow:
    0 30px 90px rgb(0 0 0 / 60%),
    inset 0 1px 0 rgb(255 255 255 / 4%);
}
.login__panel::before {
  content: '';
  position: absolute;
  inset-inline: 22%;
  top: -1px;
  height: 1px;
  background: linear-gradient(90deg, transparent, var(--gold), transparent);
  opacity: 0.7;
}
.login__brand {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 26px;
}
.login__logo {
  width: 54px;
  height: 54px;
  border-radius: 17px;
  display: grid;
  place-items: center;
  font-size: 27px;
  font-weight: 800;
  color: var(--gold);
  background: linear-gradient(145deg, #1d3d30, #0d1b16);
  border: 1px solid rgb(198 167 106 / 42%);
  box-shadow:
    0 12px 30px rgb(0 0 0 / 40%),
    inset 0 1px 0 rgb(255 255 255 / 6%);
  flex: 0 0 auto;
}
.login__eyebrow {
  margin: 0 0 2px;
  font-size: 8px;
  letter-spacing: 0.28em;
  color: var(--gold);
  font-weight: 700;
}
.login__brand h1 {
  margin: 0;
  font-size: 22px;
  font-weight: 800;
  color: var(--platinum);
}
.login__subtitle {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 11px;
}
.login__form :deep(.el-form-item__label) {
  font-weight: 600;
  color: var(--silver);
}
.login__hint {
  margin-top: 6px;
  font-size: 10px;
  color: var(--muted);
  line-height: 1.8;
}
.login__hint code {
  direction: ltr;
  unicode-bidi: embed;
}
.login__alert {
  margin-bottom: 14px;
}
.login__submit {
  width: 100%;
  margin-top: 4px;
  height: 44px;
}
.login__security {
  display: flex;
  gap: 9px;
  align-items: flex-start;
  margin-top: 20px;
  padding: 11px 13px;
  background: rgb(16 19 21 / 45%);
  border: 1px solid var(--line);
  border-radius: 12px;
  font-size: 10px;
  line-height: 1.9;
  color: var(--muted);
}
.login__security .el-icon {
  color: var(--gold);
  flex: 0 0 auto;
  margin-top: 2px;
}
.login__security p {
  margin: 0;
}
.login__help {
  margin-top: 14px;
  border: none;
  font-size: 11px;
}
.login__help :deep(.el-collapse-item__header) {
  color: var(--silver);
  background: transparent;
  border: none;
  font-size: 11px;
}
.login__help :deep(.el-collapse-item__wrap) {
  background: transparent;
  border: none;
}
.login__help ul {
  margin: 0;
  padding-inline-start: 18px;
  line-height: 2;
  color: var(--muted);
}
.login__footer {
  position: absolute;
  bottom: 20px;
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--muted);
  font-size: 10px;
}
.login__dot {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: rgb(198 167 106 / 55%);
}
</style>
