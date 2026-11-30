# ابزارهای مورد نیاز (نصب روی سیستم)

## همه‌ی سیستم‌ها
| ابزار | نسخه‌ی پیشنهادی | بررسی نصب |
|---|---|---|
| Git | ۲.۴۰+ | `git --version` |
| Node.js | ۲۲ LTS (حداقل ۲۰.۱۹) | `node -v` |
| npm (همراه Node) | ۱۰+ | `npm -v` |
| Rust (از طریق rustup) | stable، حداقل ۱.۷۷ | `rustc -V` و `cargo -V` |
| Docker Desktop | آخرین نسخه | `docker -v` (برای Synapse محلی) |
| VS Code | آخرین نسخه | — |

افزونه‌های VS Code: **Vue (Official)**، **rust-analyzer**، **Tauri**، **ESLint**.

## ویندوز
- **Microsoft C++ Build Tools** (گزینه‌ی «Desktop development with C++»)
- **WebView2 Runtime** (روی ویندوز ۱۰/۱۱ معمولاً نصب است)
- نصب Rust با `rustup-init.exe` و toolchain پیش‌فرض `stable-msvc`

## macOS
- `xcode-select --install`
- Rust از طریق rustup

## لینوکس (Ubuntu/Debian، نسخه‌ی LTS مثلاً 24.04)
```bash
sudo apt update
sudo apt install -y build-essential curl wget file libssl-dev \
  libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev \
  libwebkit2gtk-4.1-dev libsecret-1-dev pkg-config
```
برای تست keychain روی لینوکس: `gnome-keyring` (یا KWallet) باید در حال اجرا باشد.
`libssl-dev` برای کامپایل SQLCipher (جستجوی محلی) لازم است. SQLCipher خودش همراه crate باندل می‌شود و نیازی به نصب سیستم‌wide ندارد.

## ابزارهای پروژه (از طریق `npm install` نصب می‌شوند)
- `@tauri-apps/cli` (Tauri 2)، `vite`، `vue`، `vue-tsc`، `typescript`
- `element-plus`، `pinia`، `vue-router`
- `matrix-js-sdk`
- `vitest` (تست واحد)

## بعد از نصب
```bash
cd matrix-client
npm install
npm run tauri dev        # اجرای توسعه
npm test                 # تست‌های فرانت (Vitest)
npx vue-tsc --noEmit     # بررسی تایپ
cargo test --manifest-path src-tauri/Cargo.toml --lib   # تست Rust (جستجو و keychain)
```

> نکته: برای ساخت نسخه‌ی نصبی، Tauri به آیکون نیاز دارد. با `npx tauri icon path/to/icon.png` بسازید.

## Synapse محلی برای تست (بعد از اسکلت)
```bash
docker run -it --rm -v synapse-data:/data -e SYNAPSE_SERVER_NAME=localhost -e SYNAPSE_REPORT_STATS=no matrixdotorg/synapse:latest generate
docker run -d --name synapse -p 8008:8008 -v synapse-data:/data matrixdotorg/synapse:latest
```
