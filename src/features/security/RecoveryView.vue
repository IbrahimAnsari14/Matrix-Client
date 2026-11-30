<template>
  <div class="security">
    <header class="security__head">
      <el-button
        text
        circle
        class="security__back"
        aria-label="بازگشت"
        title="بازگشت"
        @click="router.push({ name: 'home' })"
      >
        <el-icon><ArrowRight /></el-icon>
      </el-button>
      <div class="security__title">
        <h1>امنیت و رمزنگاری</h1>
        <p>نشست‌ها، تأیید دستگاه، پشتیبان امن و کلید بازیابی</p>
      </div>
      <el-button text circle :loading="refreshing" @click="refresh">
        <el-icon><Refresh /></el-icon>
      </el-button>
    </header>

    <el-alert
      v-if="error"
      type="error"
      show-icon
      :closable="false"
      :title="error"
      class="security__alert"
    />
    <el-alert
      v-if="actionError && !restoreOpen && !setupOpen && !resetOpen"
      type="error"
      show-icon
      :title="actionError"
      class="security__alert"
      @close="actionError = ''"
    />

    <el-skeleton v-if="loading && !status" :rows="10" animated />

    <template v-else-if="status">
      <el-tabs v-model="tab" class="premium-tabs">
        <!-- Sessions -------------------------------------------------- -->
        <el-tab-pane name="sessions">
          <template #label>
            <span class="tab-label"><el-icon><Monitor /></el-icon> نشست‌ها</span>
          </template>

          <div class="session-current">
            <div class="session-current__icon">
              <el-icon><Monitor /></el-icon>
            </div>
            <div class="session-current__body">
              <div class="session-current__title">
                {{ currentDevice?.displayName || 'این دستگاه' }}
                <el-tag v-if="status.device.verified" type="success" size="small">تأییدشده</el-tag>
                <el-tag v-else type="warning" size="small">تأییدنشده</el-tag>
                <el-tag v-if="status.device.signedByOwner" type="primary" size="small">امضاشده</el-tag>
              </div>
              <div class="session-current__meta">
                <span>نشست فعلی</span>
                <code dir="ltr">{{ status.deviceId }}</code>
              </div>
            </div>
            <div class="session-current__actions">
              <el-button
                v-if="!status.device.verified"
                type="primary"
                :loading="verification.busy"
                @click="verification.request()"
              >
                تأیید این دستگاه
              </el-button>
              <el-button
                v-else
                :disabled="!status.crossSigning.cached.selfSigningKey"
                :loading="actionBusy === 'cross-sign'"
                @click="doCrossSign"
              >
                امضای دستگاه
              </el-button>
            </div>
          </div>

          <el-alert
            v-if="!status.device.verified"
            class="security__hint"
            type="warning"
            show-icon
            :closable="false"
            title="این دستگاه هنوز تأیید نشده است. برای خواندن پیام‌های رمزنگاری‌شده و اطمینان از هویت، آن را با ایموجی تأیید کنید."
          />

          <div v-if="verification.current" class="verification-card">
            <div class="verification-card__head">
              <span>تأیید دستگاه با ایموجی</span>
              <el-tag size="small" type="info">SAS</el-tag>
            </div>
            <p v-if="verification.current.stage === 'incoming'">
              درخواست تأیید از یک دستگاه دیگر رسید. اگر شما آن را نفرستاده‌اید، رد کنید.
            </p>
            <p v-else-if="verification.current.stage === 'waiting' || verification.current.stage === 'started'">
              در انتظار پاسخ دستگاه دیگر…
            </p>
            <p v-else-if="verification.current.stage === 'ready'">اتصال برقرار شد؛ ایموجی‌ها را مقایسه کنید.</p>
            <p v-else-if="verification.current.stage === 'done'">دستگاه با موفقیت تأیید شد.</p>
            <p v-else-if="verification.current.stage === 'cancelled'">تأیید لغو شد.</p>

            <div v-if="verification.current.stage === 'sas'" class="emoji-grid">
              <span v-for="(item, index) in verification.current.emoji" :key="index" class="emoji">
                <span>{{ item.symbol }}</span>
                <small dir="ltr">{{ item.name }}</small>
              </span>
            </div>

            <div class="verification-card__actions">
              <template v-if="verification.current.stage === 'incoming'">
                <el-button type="primary" :loading="verification.busy" @click="verification.accept">پذیرفتن</el-button>
                <el-button @click="verification.cancel">رد کردن</el-button>
              </template>
              <template v-else-if="verification.current.stage === 'ready'">
                <el-button type="primary" :loading="verification.busy" @click="verification.startEmoji">
                  نمایش ایموجی‌ها
                </el-button>
                <el-button @click="verification.cancel">لغو</el-button>
              </template>
              <template v-else-if="verification.current.stage === 'sas'">
                <el-button type="success" :loading="verification.busy" @click="verification.confirm">
                  ایموجی‌ها یکسان‌اند
                </el-button>
                <el-button type="danger" @click="verification.mismatch">یکسان نیستند</el-button>
              </template>
              <template v-else-if="verification.current.stage === 'waiting' || verification.current.stage === 'started'">
                <el-button @click="verification.cancel">لغو</el-button>
              </template>
              <template v-else>
                <el-button @click="verification.dismiss">بستن</el-button>
              </template>
            </div>
            <el-alert
              v-if="verification.error"
              type="error"
              show-icon
              :closable="false"
              :title="verification.error"
            />
          </div>

          <div class="security-section">
            <div class="security-section__head">
              <span>نشست‌های دیگر</span>
              <el-button text size="small" :loading="devicesLoading" @click="loadDevices">به‌روزرسانی</el-button>
            </div>
            <div class="devices">
              <div v-for="device in otherDevices" :key="device.deviceId" class="device">
                <div class="device__icon"><el-icon><Cellphone /></el-icon></div>
                <div class="device__body">
                  <div class="device__name">
                    {{ device.displayName }}
                    <el-tag v-if="device.verified" type="success" size="small">تأییدشده</el-tag>
                    <el-tag v-else type="warning" size="small">تأییدنشده</el-tag>
                  </div>
                  <code dir="ltr">{{ device.deviceId }}</code>
                  <el-tooltip v-if="device.ed25519" placement="top" :content="device.ed25519">
                    <span class="device__fingerprint" dir="ltr">{{ short(device.ed25519) }}</span>
                  </el-tooltip>
                </div>
                <div class="device__actions">
                  <el-button size="small" :loading="verification.busy && verifyingDevice === device.deviceId" @click="verifyDevice(device)">
                    تأیید
                  </el-button>
                  <el-button size="small" text :icon="EditPen" @click="rename(device)" />
                  <el-button size="small" text type="danger" :icon="Delete" @click="removeDevice(device)" />
                </div>
              </div>
              <el-empty v-if="!otherDevices.length" description="نشست دیگری وجود ندارد." :image-size="60" />
            </div>
          </div>

          <div class="security-section security-section--muted">
            <p>
              برای تأیید، در Element Web یا دستگاه دیگری از همین حساب وارد شوید و
              «تأیید با ایموجی» را انتخاب کنید. ایموجی‌های دو دستگاه باید دقیقاً یکسان باشند.
            </p>
          </div>

          <el-collapse class="session-tools">
            <el-collapse-item title="ابزارهای پیشرفته‌ی نشست" name="tools">
              <p class="muted">
                فقط شناسه‌ها و وضعیت‌های عمومی؛ هیچ کلید خصوصی یا توکنی نمایش داده نمی‌شود.
              </p>
              <div class="security-section__actions">
                <el-button :loading="actionBusy === 'diagnostics'" @click="runDiagnostics">
                  اجرای تشخیص
                </el-button>
                <el-button :loading="actionBusy === 'keys'" @click="loadOwnKeys">
                  کلیدهای عمومی دستگاه
                </el-button>
              </div>
              <pre v-if="ownKeys" dir="ltr" class="pre">{{ ownKeys }}</pre>
              <pre v-if="diagnostics" dir="ltr" class="pre">{{ diagnostics }}</pre>
            </el-collapse-item>
          </el-collapse>
        </el-tab-pane>

        <!-- Encryption ------------------------------------------------- -->
        <el-tab-pane name="encryption">
          <template #label>
            <span class="tab-label"><el-icon><Lock /></el-icon> رمزنگاری</span>
          </template>

          <el-alert
            v-if="decryptionHint"
            type="info"
            show-icon
            :closable="false"
            :title="decryptionHint"
            class="decrypt-hint"
          />

          <el-result
            class="backup-result"
            :icon="status.keyBackup.activeVersion ? 'success' : 'warning'"
            :title="backupTitle"
            :sub-title="backupSubtitle"
          >
            <template #extra>
              <el-button type="primary" :loading="actionBusy === 'backup'" @click="onBackupAction">
                {{ backupActionLabel }}
              </el-button>
            </template>
          </el-result>

          <div class="security-section">
            <div class="security-section__head">
              <span>کلید بازیابی</span>
              <el-tag :type="status.secretStorage.defaultKeyId ? 'success' : 'warning'" size="small">
                {{ status.secretStorage.defaultKeyId ? (status.secretStorage.unlocked ? 'باز' : 'قفل') : 'بدون کلید' }}
              </el-tag>
            </div>
            <el-descriptions :column="1" border>
              <el-descriptions-item label="شناسه‌ی کلید">
                <code dir="ltr">{{ status.secretStorage.defaultKeyId || '—' }}</code>
              </el-descriptions-item>
              <el-descriptions-item label="وضعیت فضای مخفی">
                <span>{{ status.secretStorage.ready ? 'کامل' : 'ناقص' }}</span>
              </el-descriptions-item>
              <el-descriptions-item label="کلید پشتیبان روی دستگاه">
                <span>{{ status.keyBackup.backupKeyOnDevice ? 'دارد' : 'ندارد' }}</span>
              </el-descriptions-item>
            </el-descriptions>
            <div class="security-section__actions">
              <el-button
                v-if="status.recovery.canSetup"
                type="primary"
                :loading="actionBusy === 'setup'"
                @click="openSetup"
              >
                ساخت کلید بازیابی
              </el-button>
              <el-button
                v-if="status.secretStorage.defaultKeyId"
                :loading="actionBusy === 'restore'"
                @click="openRestore"
              >
                بازیابی با کلید
              </el-button>
              <el-button
                v-if="status.secretStorage.defaultKeyId && status.crossSigning.cached.masterKey"
                :loading="actionBusy === 'change-key'"
                @click="doChangeKey"
              >
                تغییر کلید بازیابی
              </el-button>
              <el-button v-if="status.secretStorage.unlocked" @click="doLock">قفل کردن</el-button>
            </div>
            <el-alert
              v-if="!status.secretStorage.defaultKeyId && status.recovery.mode === 'verify-first'"
              type="warning"
              show-icon
              :closable="false"
              title="این حساب کلیدهای امضای متقابل دارد، اما کلید خصوصی آن‌ها روی این دستگاه نیست. ابتدا دستگاه را از تب «نشست‌ها» تأیید کنید."
            />
            <el-alert
              v-else-if="!status.secretStorage.defaultKeyId"
              type="warning"
              show-icon
              :closable="false"
              title="بدون کلید بازیابی، اگر همه‌ی دستگاه‌ها را از دست بدهید پیام‌های قدیمی قابل خواندن نیستند."
            />
          </div>

          <div class="security-section">
            <div class="security-section__head">
              <span>امضای متقابل (Cross-signing)</span>
              <el-tag :type="status.crossSigning.ready ? 'success' : 'warning'" size="small">
                {{ status.crossSigning.ready ? 'آماده' : 'آماده نیست' }}
              </el-tag>
            </div>
            <el-descriptions :column="1" border>
              <el-descriptions-item label="کلید مادر">
                <code dir="ltr">{{ status.crossSigning.masterKeyId || '—' }}</code>
              </el-descriptions-item>
              <el-descriptions-item label="کلید امضای خود">
                <code dir="ltr">{{ status.crossSigning.selfSigningKeyId || '—' }}</code>
              </el-descriptions-item>
              <el-descriptions-item label="کلید امضای کاربران">
                <code dir="ltr">{{ status.crossSigning.userSigningKeyId || '—' }}</code>
              </el-descriptions-item>
            </el-descriptions>
            <div class="security-section__actions">
              <el-button
                :disabled="!status.crossSigning.cached.selfSigningKey"
                :loading="actionBusy === 'cross-sign'"
                @click="doCrossSign"
              >
                امضای این دستگاه
              </el-button>
            </div>
            <p v-if="!status.crossSigning.cached.selfSigningKey" class="muted">
              کلید خصوصی امضا روی این دستگاه نیست. با تأیید ایموجی یا بازیابی با کلید، آن را منتقل کنید.
            </p>
          </div>

          <div class="security-section">
            <div class="security-section__head">
              <span>پشتیبان امن</span>
              <el-tag :type="status.keyBackup.exists ? 'success' : 'warning'" size="small">
                {{ status.keyBackup.exists ? `نسخه ${status.keyBackup.version}` : 'ندارد' }}
              </el-tag>
            </div>
            <el-descriptions :column="2" border>
              <el-descriptions-item label="نسخه‌ی فعال">{{ status.keyBackup.activeVersion || '—' }}</el-descriptions-item>
              <el-descriptions-item label="تعداد کلید">{{ toFa(status.keyBackup.count) }}</el-descriptions-item>
              <el-descriptions-item label="مورد اعتماد">{{ status.keyBackup.trusted ? 'بله' : 'خیر' }}</el-descriptions-item>
              <el-descriptions-item label="کلید روی دستگاه">{{ status.keyBackup.backupKeyOnDevice ? 'بله' : 'خیر' }}</el-descriptions-item>
            </el-descriptions>
            <div class="security-section__actions">
              <el-button
                v-if="status.recovery.canEnableBackup"
                :loading="actionBusy === 'enable-backup'"
                @click="doEnableBackup"
              >
                فعال‌سازی پشتیبان
              </el-button>
              <el-button
                v-if="status.keyBackup.backupKeyOnDevice"
                :loading="actionBusy === 'restore-backup'"
                @click="doRestoreBackup"
              >
                بازیابی پشتیبان
              </el-button>
              <el-button
                v-if="status.keyBackup.exists"
                text
                type="danger"
                :loading="actionBusy === 'delete-backup'"
                @click="doDeleteBackup"
              >
                حذف پشتیبان
              </el-button>
            </div>
          </div>

          <div class="security-section">
            <div class="security-section__head">
              <span>کلیدهای پیام (خروجی و ورودی)</span>
              <el-tag size="small" type="warning">حساس</el-tag>
            </div>
            <p>
              کلیدهای رمزگشایی پیام‌ها را می‌توانید با یک گذرواژه در فایل ذخیره کنید.
              این فایل اجازه می‌دهد پیام‌های قدیمی را در دستگاه دیگر بخوانید؛ آن را در جای امن نگه دارید.
            </p>
            <div class="security-section__actions">
              <el-button :icon="Download" :loading="actionBusy === 'export-keys'" @click="openExport">
                خروجی سازگار با Element
              </el-button>
              <el-button :icon="Upload" :loading="actionBusy === 'import-keys'" @click="openImport">
                وارد کردن کلیدها
              </el-button>
            </div>
          </div>

          <div class="security-section security-section--danger">
            <div class="security-section__head">
              <span>بازنشانی رمزنگاری</span>
              <el-tag type="danger" size="small">خطرناک</el-tag>
            </div>
            <p>
              اگر کلید بازیابی را برای همیشه از دست داده‌اید، این گزینه هویت امضای متقابل،
              فضای ذخیره‌ی مخفی و پشتیبان را بازنشانی می‌کند. پیام‌های قدیمی قابل بازیابی
              نخواهند بود. این کار قابل بازگشت نیست.
            </p>
            <el-button type="danger" @click="openReset">بازنشانی رمزنگاری</el-button>
          </div>
        </el-tab-pane>
      </el-tabs>
    </template>

    <!-- Setup dialog -->
    <el-dialog v-model="setupOpen" title="ساخت کلید بازیابی" width="460px" :close-on-click-modal="false">
      <p class="dialog-text">
        این حساب هنوز کلید بازیابی ندارد. با ساخت آن، کلیدهای پیام و امضای متقابل در
        فضای ذخیره‌ی مخفیِ رمزنگاری‌شده روی سرور نگه‌داری می‌شوند.
      </p>
      <el-input
        v-model="password"
        type="password"
        show-password
        placeholder="گذرواژه‌ی حساب"
        @keyup.enter="doSetup"
      />
      <p class="muted">گذرواژه فقط برای احراز هویت UIA به سرور فرستاده می‌شود و ذخیره نمی‌شود.</p>
      <el-alert v-if="actionError" type="error" show-icon :closable="false" :title="actionError" />
      <template #footer>
        <el-button @click="setupOpen = false">انصراف</el-button>
        <el-button type="primary" :loading="actionBusy === 'setup'" :disabled="!password" @click="doSetup">
          ساخت کلید
        </el-button>
      </template>
    </el-dialog>

    <!-- One-time key dialog -->
    <el-dialog
      v-model="keyOpen"
      title="کلید بازیابی شما"
      width="560px"
      :close-on-click-modal="false"
      :close-on-press-escape="false"
      :show-close="false"
    >
      <el-alert
        type="warning"
        show-icon
        :closable="false"
        title="این کلید را همین حالا در جای امن ذخیره کنید. دیگر نمایش داده نمی‌شود."
      />
      <p class="dialog-text">
        اگر این کلید را گم کنید و همه‌ی دستگاه‌ها را از دست بدهید، پیام‌های رمزنگاری‌شده
        برای همیشه غیرقابل خواندن می‌شوند. کلید فقط در حافظه‌ی همین اجرا نگه داشته می‌شود.
      </p>
      <pre dir="ltr" class="recovery-key">{{ setupResult?.recoveryKey }}</pre>
      <div class="key-actions">
        <el-button :icon="CopyDocument" @click="copyKey">کپی کلید</el-button>
        <el-checkbox v-model="savedConfirmed">کلید را در جای امن ذخیره کردم</el-checkbox>
      </div>
      <el-alert
        v-if="setupResult?.partial"
        type="error"
        show-icon
        :closable="false"
        title="راه‌اندازی کامل نشد؛ کلید ساخته شد اما برخی مراحل ناموفق بود. کلید را ذخیره کنید و وضعیت را بررسی کنید."
      />
      <ul v-if="setupResult?.warnings.length" class="warnings">
        <li v-for="(warning, index) in setupResult.warnings" :key="index">{{ warning }}</li>
      </ul>
      <template #footer>
        <el-button type="primary" :disabled="!savedConfirmed" @click="finishSetup">تأیید و بستن</el-button>
      </template>
    </el-dialog>

    <!-- Restore dialog -->
    <el-dialog v-model="restoreOpen" title="بازیابی با کلید بازیابی" width="560px" :close-on-click-modal="false">
      <p class="dialog-text">
        کلید بازیابی را وارد کنید. کلیدهای امضای متقابل و کلید پشتیبان از فضای ذخیره‌ی
        مخفی خوانده می‌شوند و پیام‌های قدیمی بازیابی می‌شوند.
      </p>
      <el-input v-model="keyInput" dir="ltr" placeholder="کلید بازیابی (با فاصله‌ها)" @keyup.enter="doRestore" />
      <div class="security-section__actions">
        <el-button type="primary" :loading="actionBusy === 'restore'" :disabled="!keyInput.trim()" @click="doRestore">
          بازیابی و باز کردن
        </el-button>
        <el-button :loading="actionBusy === 'unlock'" :disabled="!keyInput.trim()" @click="doUnlock">
          فقط باز کردن قفل
        </el-button>
      </div>
      <div v-if="restoreProgress" class="progress">
        <div class="muted">{{ progressLabel }}</div>
        <el-progress v-if="restoreProgress.total" :percentage="progressPercent" :stroke-width="8" />
      </div>
      <el-alert
        v-if="restoreResult"
        type="success"
        show-icon
        :closable="false"
        :title="`بازیابی انجام شد: ${toFa(restoreResult.imported)} از ${toFa(restoreResult.total)} کلید وارد شد.`"
      />
      <ul v-if="restoreResult?.warnings.length" class="warnings">
        <li v-for="(warning, index) in restoreResult.warnings" :key="index">{{ warning }}</li>
      </ul>
      <el-alert v-if="actionError" type="error" show-icon :closable="false" :title="actionError" />
      <template #footer>
        <el-button @click="restoreOpen = false">بستن</el-button>
      </template>
    </el-dialog>

    <!-- Reset dialog -->
    <el-dialog v-model="resetOpen" title="بازنشانی رمزنگاری" width="500px" :close-on-click-modal="false">
      <el-alert
        type="error"
        show-icon
        :closable="false"
        title="این عملیات قابل بازگشت نیست. پیام‌های قدیمی قابل بازیابی نخواهند بود."
      />
      <el-input v-model="resetPassword" type="password" show-password placeholder="گذرواژه‌ی حساب" />
      <el-input v-model="resetConfirmation" dir="ltr" placeholder="برای تأیید RESET را بنویسید" />
      <el-alert v-if="actionError" type="error" show-icon :closable="false" :title="actionError" />
      <template #footer>
        <el-button @click="resetOpen = false">انصراف</el-button>
        <el-button
          type="danger"
          :loading="actionBusy === 'reset'"
          :disabled="resetConfirmation !== 'RESET' || !resetPassword"
          @click="doReset"
        >
          بازنشانی
        </el-button>
      </template>
    </el-dialog>

    <!-- Export room keys -->
    <el-dialog v-model="exportOpen" title="خروجی رمزنگاری‌شده‌ی کلیدها" width="500px" :close-on-click-modal="false">
      <el-alert
        type="warning"
        show-icon
        :closable="false"
        title="این فایل سازگار با Element است و کلید رمزگشایی پیام‌ها را در خود دارد. آن را در جای امن نگه دارید."
      />
      <p class="dialog-text">
        یک گذرواژه انتخاب کنید. فایل خروجی فقط با همین گذرواژه باز می‌شود و بدون آن ارزشی ندارد.
      </p>
      <el-input v-model="exportPassphrase" type="password" show-password placeholder="گذرواژه‌ی فایل (حداقل ۸ نویسه)" />
      <el-input v-model="exportPassphrase2" type="password" show-password placeholder="تکرار گذرواژه" />
      <el-alert v-if="actionError" type="error" show-icon :closable="false" :title="actionError" />
      <template #footer>
        <el-button @click="exportOpen = false">انصراف</el-button>
        <el-button type="primary" :loading="actionBusy === 'export-keys'" @click="doExport">
          ساخت فایل خروجی
        </el-button>
      </template>
    </el-dialog>

    <!-- Import room keys -->
    <el-dialog v-model="importOpen" title="وارد کردن کلیدهای پیام" width="500px" :close-on-click-modal="false">
      <p class="dialog-text">
        فایل خروجی Matrix Desktop یا Element Web را انتخاب و گذرواژه‌ی آن را وارد کنید.
      </p>
      <el-button :icon="Upload" @click="keyFileInput?.click()">انتخاب فایل کلید</el-button>
      <span v-if="importFileName" class="import-file" dir="ltr">{{ importFileName }}</span>
      <input ref="keyFileInput" type="file" accept=".json,.txt,application/json,text/plain" class="hidden-input" @change="onKeyFile" />
      <el-input v-model="importPassphrase" type="password" show-password placeholder="گذرواژه‌ی فایل" />
      <el-alert v-if="actionError" type="error" show-icon :closable="false" :title="actionError" />
      <template #footer>
        <el-button @click="importOpen = false">انصراف</el-button>
        <el-button
          type="primary"
          :loading="actionBusy === 'import-keys'"
          :disabled="!importContent || !importPassphrase"
          @click="doImport"
        >
          وارد کردن
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  ArrowRight,
  Cellphone,
  CopyDocument,
  Delete,
  Download,
  EditPen,
  Lock,
  Monitor,
  Refresh,
  Upload,
} from '@element-plus/icons-vue'
import {
  changeRecoveryKey,
  crossSignCurrentDevice,
  deleteDevice,
  deleteKeyBackup,
  enableKeyBackup,
  exportRoomKeysEncrypted,
  getDevices,
  getOwnDeviceKeys,
  getSecurityDiagnostics,
  getSecurityStatus,
  importRoomKeysEncrypted,
  lockSecretStorage,
  renameDevice,
  resetEncryption,
  restoreBackupOnDevice,
  restoreWithRecoveryKey,
  setupRecovery,
  unlockSecretStorage,
  type DeviceInfo,
  type RestoreProgress,
  type RestoreResult,
  type SecurityStatus,
  type SetupRecoveryResult,
} from '../../services/matrix'
import { useRoomsStore } from '../../stores/rooms'
import { useVerificationStore } from '../../stores/verification'
import { saveExportFile } from '../../services/exportFile'

const router = useRouter()
const rooms = useRoomsStore()
const verification = useVerificationStore()

const status = ref<SecurityStatus | null>(null)
const devices = ref<DeviceInfo[]>([])
const loading = ref(true)
const refreshing = ref(false)
const devicesLoading = ref(false)
const error = ref('')
const actionError = ref('')
const actionBusy = ref('')
const verifyingDevice = ref('')
const tab = ref('sessions')

const setupOpen = ref(false)
const keyOpen = ref(false)
const restoreOpen = ref(false)
const resetOpen = ref(false)
const password = ref('')
const keyInput = ref('')
const setupResult = ref<SetupRecoveryResult | null>(null)
const savedConfirmed = ref(false)
const restoreProgress = ref<RestoreProgress | null>(null)
const restoreResult = ref<RestoreResult | null>(null)
const diagnostics = ref('')
const ownKeys = ref('')
const resetPassword = ref('')
const resetConfirmation = ref('')

const exportOpen = ref(false)
const importOpen = ref(false)
const exportPassphrase = ref('')
const exportPassphrase2 = ref('')
const importPassphrase = ref('')
const importContent = ref('')
const importFileName = ref('')
const keyFileInput = ref<HTMLInputElement | null>(null)

const currentDevice = computed(() => devices.value.find((device) => device.current))
const otherDevices = computed(() => devices.value.filter((device) => !device.current))

const backupTitle = computed(() => {
  if (status.value?.keyBackup.activeVersion) return 'پشتیبان امن فعال است'
  if (status.value?.keyBackup.exists) return 'پشتیبان امن آماده است'
  return 'پشتیبان امن غیرفعال است'
})

const backupSubtitle = computed(() => {
  if (status.value?.keyBackup.activeVersion) {
    return `نسخه ${status.value.keyBackup.version} دارای ${toFa(status.value.keyBackup.count)} کلید است.`
  }
  if (status.value?.keyBackup.exists) {
    return 'کلید پشتیبان روی سرور وجود دارد. برای بازیابی، کلید بازیابی را وارد کنید.'
  }
  return 'با ساخت پشتیبان، کلیدهای رمزنگاری در سرور به‌صورت رمزشده نگه‌داری می‌شوند.'
})

const backupActionLabel = computed(() => {
  if (status.value?.keyBackup.backupKeyOnDevice && status.value?.keyBackup.exists) return 'بازیابی پشتیبان'
  if (status.value?.recovery.canSetup) return 'ساخت کلید بازیابی'
  if (status.value?.recovery.canEnableBackup) return 'فعال‌سازی پشتیبان'
  return 'بازیابی با کلید'
})

const decryptionHint = computed(() => {
  const current = status.value
  if (!current) return ''
  if (current.keyBackup.exists && !current.keyBackup.backupKeyOnDevice) {
    return 'پشتیبان امن روی سرور هست، اما کلید آن روی این دستگاه نیست. برای خواندن پیام‌های قدیمی «بازیابی با کلید» را انجام دهید.'
  }
  if (!current.crossSigning.cached.selfSigningKey) {
    return 'کلیدهای امضای متقابل روی این دستگاه نیستند؛ این دستگاه را از Element با تأیید ایموجی تأیید کنید یا با کلید بازیابی وارد شوید.'
  }
  if (!current.secretStorage.defaultKeyId) {
    return 'این حساب کلید بازیابی ندارد؛ بدون آن پیام‌های قدیمی پس از گم‌شدن دستگاه قابل خواندن نیستند.'
  }
  if (!current.secretStorage.unlocked) {
    return 'کلید بازیابی روی این دستگاه قفل است؛ برای خواندن پیام‌های قدیمی آن را باز کنید.'
  }
  return ''
})

const progressPercent = computed(() => {
  const progress = restoreProgress.value
  if (!progress?.total) return 0
  return Math.min(100, Math.round(((progress.imported ?? 0) / progress.total) * 100))
})

const progressLabel = computed(() => {
  const progress = restoreProgress.value
  if (!progress) return ''
  switch (progress.stage) {
    case 'verify':
      return 'بررسی کلید بازیابی…'
    case 'cross-signing':
      return 'ورود کلیدهای امضای متقابل…'
    case 'backup-key':
      return 'خواندن کلید پشتیبان…'
    case 'backup-fetch':
      return 'دریافت پشتیبان از سرور…'
    case 'backup':
      return `بازیابی ${toFa(progress.imported ?? 0)} از ${toFa(progress.total ?? 0)} کلید…`
    default:
      return 'پایان بازیابی.'
  }
})

function toFa(value: number): string {
  return new Intl.NumberFormat('fa-IR').format(value)
}

function short(value: string | null): string {
  if (!value) return '—'
  return value.length > 22 ? `${value.slice(0, 12)}…${value.slice(-5)}` : value
}

async function refresh() {
  refreshing.value = true
  try {
    status.value = await getSecurityStatus()
    error.value = ''
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'خواندن وضعیت امنیت ناموفق بود.'
  } finally {
    loading.value = false
    refreshing.value = false
  }
  await loadDevices()
}

async function loadDevices() {
  devicesLoading.value = true
  try {
    devices.value = await getDevices()
  } catch {
    devices.value = []
  } finally {
    devicesLoading.value = false
  }
}

async function run(action: string, fn: () => Promise<void>) {
  actionBusy.value = action
  actionError.value = ''
  try {
    await fn()
  } catch (e) {
    actionError.value = e instanceof Error ? e.message : 'عملیات ناموفق بود.'
  } finally {
    actionBusy.value = ''
    await refresh()
  }
}

onMounted(async () => {
  verification.init()
  await rooms.load().catch(() => undefined)
  await refresh()
})

onBeforeRouteLeave(async () => {
  if (!setupResult.value) return true
  try {
    await ElMessageBox.confirm(
      'کلید بازیابی هنوز تأیید/ذخیره نشده است. با خروج، این کلید دیگر نمایش داده نمی‌شود و اگر آن را جایی ذخیره نکرده‌اید، دسترسی به پیام‌های قدیمی از دست می‌رود.',
      'کلید ذخیره‌نشده',
      {
        confirmButtonText: 'خروج بدون ذخیره',
        cancelButtonText: 'ماندن و ذخیره',
        type: 'warning',
      },
    )
    return true
  } catch {
    return false
  }
})

function openSetup() {
  actionError.value = ''
  password.value = ''
  setupOpen.value = true
}

async function doSetup() {
  await run('setup', async () => {
    setupResult.value = await setupRecovery(password.value)
    password.value = ''
    setupOpen.value = false
    savedConfirmed.value = false
    keyOpen.value = true
  })
}

async function finishSetup() {
  if (!savedConfirmed.value) return
  setupResult.value = null
  keyOpen.value = false
  savedConfirmed.value = false
  ElMessage.success('کلید بازیابی ثبت شد. آن را در جای امن نگه دارید.')
  await refresh()
}

async function copyKey() {
  if (!setupResult.value) return
  try {
    await navigator.clipboard.writeText(setupResult.value.recoveryKey)
    ElMessage.success('کلید کپی شد. کلیپ‌بورد را پس از انتقال پاک کنید.')
  } catch {
    ElMessage.error('کپی خودکار ناموفق بود؛ کلید را دستی انتخاب و کپی کنید.')
  }
}

function openRestore() {
  actionError.value = ''
  keyInput.value = ''
  restoreResult.value = null
  restoreProgress.value = null
  restoreOpen.value = true
}

async function doRestore() {
  await run('restore', async () => {
    restoreResult.value = null
    restoreProgress.value = { stage: 'verify' }
    try {
      restoreResult.value = await restoreWithRecoveryKey(keyInput.value, (progress) => {
        restoreProgress.value = progress
      })
      ElMessage.success('بازیابی انجام شد.')
    } finally {
      keyInput.value = ''
    }
  })
}

async function doUnlock() {
  await run('unlock', async () => {
    await unlockSecretStorage(keyInput.value)
    keyInput.value = ''
    restoreOpen.value = false
    ElMessage.success('فضای ذخیره‌ی مخفی باز شد.')
  })
}

async function doLock() {
  lockSecretStorage()
  await refresh()
}

function onBackupAction() {
  if (status.value?.recovery.canSetup) return openSetup()
  if (status.value?.keyBackup.backupKeyOnDevice && status.value?.keyBackup.exists) return doRestoreBackup()
  if (status.value?.recovery.canEnableBackup) return doEnableBackup()
  return openRestore()
}

async function doEnableBackup() {
  try {
    await ElMessageBox.confirm(
      'یک نسخه‌ی پشتیبان جدید ساخته می‌شود. کلید آن در فضای ذخیره‌ی مخفی ذخیره خواهد شد. ادامه می‌دهید؟',
      'فعال‌سازی پشتیبان',
      { confirmButtonText: 'فعال‌سازی', cancelButtonText: 'انصراف', type: 'warning' },
    )
  } catch {
    return
  }
  await run('enable-backup', async () => {
    await enableKeyBackup()
    ElMessage.success('پشتیبان کلید پیام‌ها فعال شد.')
  })
}

async function doRestoreBackup() {
  await run('restore-backup', async () => {
    restoreResult.value = await restoreBackupOnDevice((progress) => {
      restoreProgress.value = progress
    })
    ElMessage.success('بازیابی پشتیبان انجام شد.')
  })
}

async function doDeleteBackup() {
  try {
    await ElMessageBox.confirm(
      'پشتیبان کلید پیام‌ها از سرور حذف می‌شود. اگر کلیدهای محلی را از دست بدهید، پیام‌های قدیمی قابل بازیابی نیستند. ادامه می‌دهید؟',
      'حذف پشتیبان امن',
      { confirmButtonText: 'حذف', cancelButtonText: 'انصراف', type: 'warning' },
    )
  } catch {
    return
  }
  await run('delete-backup', async () => {
    await deleteKeyBackup()
    ElMessage.success('پشتیبان از سرور حذف شد.')
  })
}

async function doChangeKey() {
  try {
    await ElMessageBox.confirm(
      'یک کلید بازیابی جدید ساخته می‌شود و کلید قبلی دیگر پیش‌فرض نخواهد بود. کلید جدید را باید ذخیره کنید. ادامه می‌دهید؟',
      'تغییر کلید بازیابی',
      { confirmButtonText: 'ساخت کلید جدید', cancelButtonText: 'انصراف', type: 'warning' },
    )
  } catch {
    return
  }
  await run('change-key', async () => {
    setupResult.value = await changeRecoveryKey()
    savedConfirmed.value = false
    keyOpen.value = true
  })
}

async function doCrossSign() {
  await run('cross-sign', async () => {
    await crossSignCurrentDevice()
    ElMessage.success('این دستگاه امضا شد.')
  })
}

async function verifyDevice(device: DeviceInfo) {
  verifyingDevice.value = device.deviceId
  await verification.request(device.deviceId)
  verifyingDevice.value = ''
}

async function rename(device: DeviceInfo) {
  try {
    const result = await ElMessageBox.prompt('نام جدید دستگاه:', 'تغییر نام دستگاه', {
      inputValue: device.displayName,
      confirmButtonText: 'ذخیره',
      cancelButtonText: 'انصراف',
    })
    if (!result.value?.trim()) return
    await renameDevice(device.deviceId, result.value)
    await loadDevices()
  } catch {
    // Cancelled or failed.
  }
}

async function removeDevice(device: DeviceInfo) {
  try {
    const result = await ElMessageBox.prompt(
      'برای حذف دستگاه، گذرواژه‌ی حساب را وارد کنید. دستگاه حذف‌شده دیگر نمی‌تواند پیام‌های جدید را بخواند.',
      'حذف دستگاه',
      {
        inputType: 'password',
        confirmButtonText: 'حذف دستگاه',
        cancelButtonText: 'انصراف',
        type: 'warning',
      },
    )
    if (!result.value) return
    await deleteDevice(device.deviceId, result.value)
    ElMessage.success('دستگاه حذف شد.')
    await loadDevices()
  } catch (e) {
    if (e instanceof Error && e.message) ElMessage.error(e.message)
  }
}

async function runDiagnostics() {
  actionBusy.value = 'diagnostics'
  actionError.value = ''
  try {
    diagnostics.value = JSON.stringify(await getSecurityDiagnostics(), null, 2)
  } catch (e) {
    actionError.value = e instanceof Error ? e.message : 'تشخیص ناموفق بود.'
  } finally {
    actionBusy.value = ''
  }
}

async function loadOwnKeys() {
  actionBusy.value = 'keys'
  try {
    const keys = await getOwnDeviceKeys()
    ownKeys.value = `Ed25519 fingerprint:\n${keys.ed25519}\n\nCurve25519 identity key:\n${keys.curve25519}`
  } catch (e) {
    actionError.value = e instanceof Error ? e.message : 'خواندن کلیدها ناموفق بود.'
  } finally {
    actionBusy.value = ''
  }
}

function openReset() {
  actionError.value = ''
  resetPassword.value = ''
  resetConfirmation.value = ''
  resetOpen.value = true
}

function openExport() {
  actionError.value = ''
  exportPassphrase.value = ''
  exportPassphrase2.value = ''
  exportOpen.value = true
}

async function downloadText(filename: string, content: string): Promise<string | null> {
  try {
    const saved = await saveExportFile(filename, content)
    if (saved) return saved
  } catch {
    // Fall through to the browser download.
  }
  const blob = new Blob([content], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return null
}

async function doExport() {
  if (exportPassphrase.value.length < 8) {
    actionError.value = 'گذرواژه باید حداقل ۸ نویسه باشد.'
    return
  }
  if (exportPassphrase.value !== exportPassphrase2.value) {
    actionError.value = 'تکرار گذرواژه یکسان نیست.'
    return
  }
  actionBusy.value = 'export-keys'
  actionError.value = ''
  try {
    const result = await exportRoomKeysEncrypted(exportPassphrase.value)
    const savedPath = await downloadText(result.filename, result.content)
    exportOpen.value = false
    ElMessage.success(
      savedPath
        ? `${toFa(result.count)} کلید رمزنگاری‌شده در «${savedPath}» ذخیره شد.`
        : `${toFa(result.count)} کلید رمزنگاری‌شده در فایل ذخیره شد.`,
    )
  } catch (e) {
    actionError.value = e instanceof Error ? e.message : 'خروجی گرفتن از کلیدها ناموفق بود.'
  } finally {
    actionBusy.value = ''
    exportPassphrase.value = ''
    exportPassphrase2.value = ''
  }
}

function openImport() {
  actionError.value = ''
  importPassphrase.value = ''
  importContent.value = ''
  importFileName.value = ''
  importOpen.value = true
}

async function onKeyFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    importContent.value = await file.text()
    importFileName.value = file.name
  } catch {
    actionError.value = 'خواندن فایل کلید ناموفق بود.'
  }
}

async function doImport() {
  if (!importContent.value || !importPassphrase.value) return
  actionBusy.value = 'import-keys'
  actionError.value = ''
  try {
    const count = await importRoomKeysEncrypted(importContent.value, importPassphrase.value)
    importOpen.value = false
    ElMessage.success(`${toFa(count)} کلید پیام وارد شد.`)
  } catch (e) {
    actionError.value = e instanceof Error ? e.message : 'وارد کردن کلیدها ناموفق بود.'
  } finally {
    actionBusy.value = ''
    importPassphrase.value = ''
  }
}

async function doReset() {
  await run('reset', async () => {
    await resetEncryption(resetPassword.value, resetConfirmation.value)
    resetPassword.value = ''
    resetConfirmation.value = ''
    resetOpen.value = false
    ElMessage.success('رمزنگاری بازنشانی شد. اکنون می‌توانید کلید بازیابی جدید بسازید.')
  })
}
</script>

<style scoped>
.security {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 24px clamp(16px, 4vw, 52px) 48px;
  background:
    radial-gradient(900px 500px at 50% 0%, rgb(36 74 60 / 8%), transparent 65%),
    var(--main-bg);
}
.security__head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 18px;
}
.security__back {
  color: var(--gold);
  border: 1px solid rgb(198 167 106 / 22%);
}
.security__title {
  flex: 1;
}
.security__title h1 {
  margin: 0 0 3px;
  font-size: 22px;
  font-weight: 800;
}
.security__title p {
  margin: 0;
  font-size: 11px;
  color: var(--muted);
}
.security__alert {
  margin-bottom: 12px;
  max-width: 1100px;
}
.tab-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.tab-label .el-icon {
  color: var(--gold);
}
.session-current {
  display: flex;
  align-items: center;
  gap: 13px;
  padding: 16px;
  border-radius: 16px;
  background: linear-gradient(135deg, rgb(36 74 60 / 38%), rgb(37 42 41 / 55%));
  border: 1px solid rgb(198 167 106 / 25%);
  margin-bottom: 14px;
}
.session-current__icon {
  width: 46px;
  height: 46px;
  border-radius: 14px;
  display: grid;
  place-items: center;
  background: rgb(16 25 21 / 60%);
  border: 1px solid rgb(198 167 106 / 25%);
  color: var(--gold);
  font-size: 21px;
}
.session-current__body {
  flex: 1;
  min-width: 0;
}
.session-current__title {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-weight: 700;
  color: var(--platinum);
  font-size: 14px;
}
.session-current__meta {
  display: flex;
  gap: 10px;
  align-items: center;
  font-size: 10px;
  color: var(--muted);
  margin-top: 4px;
}
.session-current__meta code {
  font-size: 9px;
}
.security__hint {
  margin-bottom: 14px;
}
.verification-card {
  padding: 14px;
  border-radius: 14px;
  background: var(--graphite-2);
  border: 1px solid var(--line);
  margin-bottom: 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.verification-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: 700;
  color: var(--platinum);
}
.verification-card p {
  margin: 0;
  font-size: 12px;
  color: var(--silver);
  line-height: 1.9;
}
.verification-card__actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.emoji-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(76px, 1fr));
  gap: 7px;
  max-width: 620px;
}
.emoji {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  background: var(--graphite);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 7px 3px;
}
.emoji span {
  font-size: 27px;
}
.emoji small {
  font-size: 8px;
  color: var(--muted);
}
.security-section {
  padding: 16px;
  border-radius: 16px;
  background: var(--graphite);
  border: 1px solid var(--line);
  margin-bottom: 14px;
}
.security-section__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-weight: 700;
  color: var(--platinum);
  margin-bottom: 10px;
}
.security-section__actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 10px;
}
.security-section--muted {
  background: var(--graphite-2);
}
.security-section--muted p,
.security-section p {
  margin: 0;
  font-size: 12px;
  line-height: 2;
  color: var(--silver);
}
.security-section--danger {
  border-color: rgb(194 91 91 / 30%);
  background: #211818;
}
.devices {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.device {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 9px;
  border-radius: 12px;
  border: 1px solid transparent;
}
.device:hover {
  background: rgb(255 255 255 / 3%);
  border-color: var(--line);
}
.device__icon {
  color: var(--gold);
  font-size: 19px;
  padding-top: 2px;
}
.device__body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.device__name {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 12px;
  font-weight: 600;
  color: var(--platinum);
}
.device__body code {
  font-size: 9px;
  width: fit-content;
}
.device__fingerprint {
  font-size: 9px;
  color: var(--muted);
  direction: ltr;
}
.device__actions {
  display: flex;
  gap: 0;
  align-items: center;
}
.session-tools {
  margin-top: 14px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--graphite);
  padding: 0 14px;
}
.session-tools :deep(.el-collapse-item__header) {
  background: transparent;
  border: none;
  color: var(--silver);
  font-weight: 700;
}
.session-tools :deep(.el-collapse-item__wrap) {
  background: transparent;
  border: none;
}
.hidden-input {
  display: none;
}
.import-file {
  display: inline-block;
  margin: 8px 0;
  font-size: 10px;
  color: var(--gold-soft);
  overflow-wrap: anywhere;
}
.decrypt-hint {
  margin-bottom: 14px;
}
.backup-result {
  padding: 6px 0 18px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 16px;
}
.muted {
  color: var(--muted) !important;
  font-size: 11px !important;
}
.dialog-text {
  margin: 0 0 12px;
  font-size: 12px;
  line-height: 2;
  color: var(--silver);
}
.recovery-key {
  font-size: 15px;
  line-height: 2;
  letter-spacing: 0.04em;
  background: var(--graphite-2);
  border: 1px dashed rgb(198 167 106 / 45%);
  border-radius: 12px;
  padding: 14px;
  user-select: all;
  overflow-wrap: anywhere;
  color: var(--gold-soft);
  margin: 12px 0;
}
.key-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.warnings {
  margin: 10px 0 0;
  padding-inline-start: 20px;
  font-size: 11px;
  line-height: 2;
  color: var(--gold-soft);
}
.progress {
  margin-top: 10px;
}
.pre {
  margin-top: 10px;
  padding: 12px;
  background: var(--graphite-2);
  border: 1px solid var(--line);
  border-radius: 10px;
  font-size: 10px;
  line-height: 1.7;
  max-height: 360px;
  overflow: auto;
  user-select: text;
}
</style>
