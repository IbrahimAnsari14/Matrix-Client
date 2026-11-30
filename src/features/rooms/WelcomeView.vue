<template>
  <div class="welcome">
    <div class="welcome__glow" aria-hidden="true"></div>
    <div class="welcome__inner">
      <div class="welcome__monogram">M</div>
      <p class="welcome__eyebrow">MATRIX DESKTOP</p>
      <h1>فضایی امن برای گفتگوهای شما</h1>
      <p class="welcome__lead">
        از فهرست گفتگوها در سمت راست، یک اتاق را انتخاب کنید یا گفتگوی جدیدی بسازید.
        همه‌ی پیام‌های رمزنگاری‌شده فقط روی دستگاه‌های مجاز خوانده می‌شوند.
      </p>

      <div class="welcome__features">
        <div class="welcome__feature">
          <el-icon><Lock /></el-icon>
          <div>
            <strong>رمزنگاری سرتاسری</strong>
            <span>پیام‌های خصوصی شما روی سرور قابل خواندن نیستند.</span>
          </div>
        </div>
        <div class="welcome__feature">
          <el-icon><Microphone /></el-icon>
          <div>
            <strong>پیام صوتی</strong>
            <span>با یک کلیک صدا ضبط کنید و بفرستید.</span>
          </div>
        </div>
        <div class="welcome__feature">
          <el-icon><Bell /></el-icon>
          <div>
            <strong>اعلان‌ها</strong>
            <span>وقتی برنامه در پس‌زمینه است، پیام جدید را می‌بینید.</span>
          </div>
        </div>
      </div>

      <div class="welcome__hint">
        <el-icon><Search /></el-icon>
        <span>برای جستجو در پیام‌ها، از نوار جستجوی بالای فهرست گفتگوها استفاده کنید.</span>
      </div>
    </div>

    <footer class="welcome__footer">
      <span class="welcome__dot"></span>
      <span>رمزنگاری سرتاسری</span>
      <span class="welcome__dot"></span>
      <span>فارسی و راست‌به‌چپ</span>
      <span class="welcome__dot"></span>
      <span>ساخته‌شده برای Synapse</span>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { Bell, Lock, Microphone, Search } from '@element-plus/icons-vue'
</script>

<style scoped>
.welcome {
  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40px 24px;
  overflow: hidden;
}
.welcome__glow {
  position: absolute;
  width: min(720px, 90vw);
  height: min(720px, 90vw);
  border-radius: 50%;
  background:
    radial-gradient(circle, rgb(36 74 60 / 22%) 0%, transparent 62%),
    radial-gradient(circle at 65% 35%, rgb(198 167 106 / 7%) 0%, transparent 45%);
  filter: blur(12px);
  top: 45%;
  left: 50%;
  transform: translate(-50%, -50%);
  pointer-events: none;
}
.welcome__inner {
  position: relative;
  z-index: 1;
  max-width: 610px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.welcome__monogram {
  width: 74px;
  height: 74px;
  border-radius: 24px;
  display: grid;
  place-items: center;
  font-size: 32px;
  font-weight: 800;
  color: var(--gold);
  background: linear-gradient(145deg, #1d3d30, #0d1b16);
  border: 1px solid rgb(198 167 106 / 42%);
  box-shadow:
    0 20px 50px rgb(0 0 0 / 45%),
    inset 0 1px 0 rgb(255 255 255 / 7%),
    0 0 40px rgb(198 167 106 / 6%);
  margin-bottom: 22px;
}
.welcome__eyebrow {
  margin: 0 0 10px;
  font-size: 10px;
  letter-spacing: 0.32em;
  color: var(--gold);
  font-weight: 700;
}
.welcome__inner h1 {
  margin: 0 0 14px;
  font-size: clamp(24px, 3vw, 34px);
  font-weight: 800;
  line-height: 1.35;
  color: var(--platinum);
}
.welcome__lead {
  margin: 0;
  font-size: 14px;
  line-height: 2.1;
  color: var(--silver);
  max-width: 530px;
}
.welcome__features {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin-top: 30px;
  width: 100%;
}
.welcome__feature {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  text-align: start;
  padding: 13px;
  border-radius: 14px;
  background: rgb(37 42 41 / 55%);
  border: 1px solid var(--line);
  backdrop-filter: blur(6px);
}
.welcome__feature .el-icon {
  color: var(--gold);
  font-size: 17px;
  margin-top: 2px;
  flex: 0 0 auto;
}
.welcome__feature div {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.welcome__feature strong {
  font-size: 12px;
  color: var(--platinum);
}
.welcome__feature span {
  font-size: 10px;
  line-height: 1.8;
  color: var(--muted);
}
.welcome__hint {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 18px;
  padding: 9px 14px;
  border-radius: 999px;
  background: rgb(198 167 106 / 6%);
  border: 1px solid rgb(198 167 106 / 14%);
  color: var(--muted);
  font-size: 11px;
}
.welcome__hint .el-icon {
  color: var(--gold);
}
.welcome__footer {
  position: absolute;
  bottom: 22px;
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--muted);
  font-size: 10px;
  letter-spacing: 0.03em;
}
.welcome__dot {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: rgb(198 167 106 / 55%);
}
@media (max-width: 760px) {
  .welcome__features {
    grid-template-columns: 1fr;
  }
  .welcome__footer {
    display: none;
  }
}
</style>
