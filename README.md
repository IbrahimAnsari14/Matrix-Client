# Matrix Desktop

A lightweight desktop Matrix client built with **Tauri 2**, **Vue 3**, **TypeScript**, **Pinia** and **matrix-js-sdk** (Rust crypto backend). It targets a self-hosted **Synapse** homeserver and a Persian/RTL UI.

![Login page](docs/screenshots/login.png)

A friendly Persian walkthrough is available in [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md). Packaging and installation for Windows, macOS, Debian and Fedora/RHEL are covered in [`docs/BUILD_AND_INSTALL.md`](docs/BUILD_AND_INSTALL.md).

| Room | Security | Settings |
| --- | --- | --- |
| ![Room](docs/screenshots/room.png) | ![Security](docs/screenshots/security.png) | ![Settings](docs/screenshots/settings.png) |

## Features

- Password login with `.well-known/matrix/client` discovery (HTTPS; HTTP only for loopback).
- Room list with unread/highlight counters, invites (accept/decline), create room, create DM, join by room ID/alias or a matrix.to link, leave, and **delete chat** (leave + forget) from either the room menu or the list’s per-room menu.
- **Public room links**: creating a public room generates a server alias and a `matrix.to` share link; the room header has a **لینک اتاق** button with copy support.
- Message timeline: encrypted and unencrypted rooms, edits, redactions, image/file/video messages (authenticated media via blob URLs), typing indicators, read receipts, pagination, date separators, jump-to-message.
- **Any-file upload**: the paperclip button sends images, video, audio files, PDFs, archives and other files; images get dimensions, audio/video get duration metadata, and encrypted rooms encrypt the attachment client-side.
- **Voice messages**: record with the microphone, encrypt the attachment, and send an `m.audio` voice message. Recordings are converted to 16-bit mono WAV before upload for reliable WebKitGTK/Element playback, with duration metadata and an in-app player.
- **Notifications**: OS notifications while the window is in the background, and privacy-preserving in-app toasts while the app is open; click-to-open the room.
- **General settings**: display name, avatar upload/removal, notification preferences and account/device information.
- **Full E2EE management**
  - Rust crypto (matrix-sdk-crypto-wasm) with an encrypted IndexedDB store.
  - Secret storage (4S), recovery key creation/restore/unlock.
  - Cross-signing (master/self-signing/user-signing), device signing.
  - Server-side key backup enable/restore, restore progress.
  - SAS/emoji device verification with incoming requests handled anywhere in the app.
  - Device list with trust state, public fingerprints, rename and delete.
  - Passphrase-encrypted room-key export/import in Element's standard megolm-export format (PBKDF2-HMAC-SHA512 + AES-256-CTR + HMAC-SHA256); legacy Matrix Desktop envelopes remain importable.
  - Change recovery key, delete server key backup, and a guarded full encryption reset.
- **Encrypted local search**
  - SQLCipher database + SQLite FTS5, implemented in Rust.
  - Persian/Arabic normalization: `ي/ی`, `ك/ک`, `ة/ه`, alef/hamza variants, tatweel, diacritics, ZWNJ (نیم‌فاصله), Persian/Arabic digits, case folding.
  - Prefix search, relevance ranking, snippets with safe highlighting, room filter, pagination.
  - Search DB key generated in Rust and kept in the OS keychain; it never crosses the IPC boundary. Logout wipes the DB and key.
- Security-minded defaults: no tokens/keys in `localStorage`, no plaintext logs, minimal Tauri capabilities, strict CSP, safe link/URL handling, no `v-html` for message content.

## Requirements

- Node.js 20+ (22 LTS recommended)
- Rust stable (1.77+; newer is recommended)
- Tauri 2 system dependencies (Linux: `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libssl-dev`, `build-essential`, `pkg-config`)
- An OS keychain provider (GNOME Keyring / KWallet / macOS Keychain / Windows Credential Manager)
- GStreamer audio codecs on Linux (`gstreamer1.0-plugins-base`, `plugins-good`, `plugins-bad`/`libav` for Opus/WebM/Ogg playback)
- A Synapse homeserver. For local development: `http://localhost:8008`.

The local search database is compiled with **SQLCipher** (`rusqlite` feature `bundled-sqlcipher`). On Linux this needs OpenSSL development headers (`libssl-dev`); SQLCipher itself is bundled.

## Run

```bash
npm install
npm run tauri dev
```

If the window is black/empty on a Wayland or hybrid-GPU Linux desktop, start with
software WebKit rendering (this is an environment workaround, not a code path):

```bash
WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1 npm run tauri dev
```

Build a release bundle:

```bash
npm run tauri build
```

## Tests

```bash
npm test                                  # frontend unit tests (Vitest)
npx vue-tsc --noEmit                      # TypeScript check
npm run build                             # production build
cargo test --manifest-path src-tauri/Cargo.toml --lib   # Rust search/secrets tests
```

A live manual smoke test against Synapse is documented in `docs/PROGRESS.md`.

## Project layout

```
src/
  features/
    auth/                LoginView
    layout/              MainLayout (persistent room sidebar)
    rooms/               RoomsView (sidebar), WelcomeView, RoomView
    search/              SearchView
    security/            RecoveryView (E2EE / recovery / devices / backup)
    settings/            SettingsView (profile, notifications, about)
  components/            AudioPlayer, MessageItem, MxcAvatar, MxcImage, ...
  services/
    matrix/              client, crypto, keyExportCrypto, attachments,
                         media, notifications, verification, search, util
                         (all matrix-js-sdk imports live here)
    localSearch.ts       Tauri bridge to Rust search
    secrets.ts           Tauri bridge to the OS keychain
    exportFile.ts        Tauri bridge for saving encrypted key exports
  stores/                session, rooms, timeline, search, verification
src-tauri/
  src/secrets.rs         keychain allowlist
  src/search.rs          SQLCipher + FTS5 + Persian normalization
  src/lib.rs             Tauri commands
docs/PROGRESS.md         Detailed implementation and design notes
```

## Security model (short)

- Access token, device id, homeserver and crypto-store key are stored in the OS keychain via Rust. The frontend can only request allowlisted keys.
- The crypto store is IndexedDB encrypted with a 256-bit key from the keychain.
- The local search DB is SQLCipher-encrypted. Its key is generated and used only in Rust and is **not** in the frontend allowlist.
- Message content is rendered as text, never HTML. Media is fetched with the access token inside the service layer and exposed to the DOM as blob URLs.
- Room-key exports use the Matrix/Element standard: PBKDF2-HMAC-SHA512, AES-256-CTR and HMAC-SHA256. They can be imported by Element Web and vice versa. Legacy Matrix Desktop envelopes are still importable; the SDK never writes plaintext Megolm sessions to disk.
- Notification previews can be disabled; when they are off only the sender name and “new message” are shown.
- Logout stops sync, clears the encrypted crypto store, deletes keychain secrets, and resets the local search DB and key.

## Known limitations

See `docs/PROGRESS.md` for the full list. Highlights: QR-code verification is not implemented (SAS/emoji only), SSO/MAS login is not supported (password login only), local search indexes only history that has been decrypted/loaded on this device, and there is no voice transcription. Notification delivery still depends on the desktop's notification daemon (`notify-rust`/D-Bus).
