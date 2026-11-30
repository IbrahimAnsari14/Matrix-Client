# Implementation and progress report

This document explains what was wrong with the original project, what was implemented, why the design looks the way it does, how it was tested, and what remains. It is meant to be read together with `README.md` and the code.

---

## 1. Summary

The project started as a partial Tauri/Vue client with four pages (login, room list, room, security). It did not compile under TypeScript, the room page was read-only-ish and minimal, and the E2EE/recovery logic had several correctness and safety bugs. Local search did not exist.

The completed state:

- The frontend type-checks and builds (`vue-tsc --noEmit`, `vite build`).
- The Rust side adds an encrypted SQLCipher + FTS5 local search engine with Persian/Arabic normalization and unit tests.
- Session, room list, timeline, media, E2EE, verification, recovery, backup, devices and search are split into a small service layer; `matrix-js-sdk` is imported only inside `src/services/matrix/`.
- The UI has a persistent room sidebar (like a desktop messenger), a complete room timeline, a local search page, and a full security/recovery page.
- Recovery-key setup/restore/unlock was redesigned around a session-scoped secret-storage key cache and explicit safety preconditions.
- Logout removes the crypto store, all keychain secrets, the search database and its key.

A live smoke test was performed against the local Synapse (`admin`/`admin`) in both Tauri and a headless Firefox+Marionette harness: login, encrypted room creation, fake-microphone recording, encrypted voice send, sender playback, received voice playback from a second account, profile display-name save, settings/security tabs, and the key-export UI were exercised. Static checks, unit tests, a production build, and `cargo check` also pass. The remaining manual checklist items (SAS against Element, restore-on-second-device) still need a real second client/device.

---

## 2. Starting point (audit)

### 2.1 Build and type errors

`npm run build` failed with:

1. `src/features/rooms/RoomsView.vue` — implicit `any` in the table row handler.
2. `src/services/matrix/index.ts` — `getSecretStorageKey` returned `Uint8Array<ArrayBufferLike>`, while the SDK expects `Uint8Array<ArrayBuffer>`.
3. `"sync"` was passed to `MatrixClient.on/off/startClient`, but the SDK expects `ClientEvent.Sync` (typed enum).

These are fixed.

### 2.2 Missing functionality

- No room creation, DM creation, join, invite accept/decline, leave.
- Room list did not update when new messages arrived; no unread/highlight counts, no last message, no invites, no avatars.
- Timeline showed only plain text; no sender names, timestamps, edits, redactions, images/files, typing, read receipts, pagination UX, date separators.
- Media was not loaded at all.
- Security page was a debug form; no device list, no cross-signing status, no backup status, no restore progress, no recovery-key one-time display UX.
- No local search.
- No `MxcAvatar` / image components, no app shell.

### 2.3 Recovery-key bugs found

These are the important ones, because they can lose access to message history:

1. **The recovery key was discarded after setup.** `pendingRecoveryKey` was set for the duration of `setupRecovery()` and set to `null` in `finally`. Any later 4S operation (key-backup key storage, `checkKeyBackupAndEnable`, etc.) had no key and failed. The SDK's `cacheSecretStorageKey` callback was not implemented.
2. **Restore never imported cross-signing keys.** `restoreWithRecoveryKey()` loaded the backup key and restored the backup, but never called `bootstrapCrossSigning`, so the device was not signed with the account identity and remained untrusted.
3. **Setup could replace an existing identity.** There were no real preconditions. Calling `bootstrapCrossSigning` on an account whose cross-signing keys exist but are not local can create and publish *new* master/self/user-signing keys. That silently replaces the account identity. The old code only checked the backup key.
4. **Interactive-auth callback dropped the result.** `passwordAuth` called `await makeRequest(...)` but did not `return` it. UIA callbacks are supposed to return the request result, so a 401/session challenge could be lost.
5. **Wrong-key handling was weak.** If multiple 4S keys exist, the callback returned the first key id with the user's key bytes. The id and key could mismatch. It now returns the default key when it is among the candidates, a sole candidate, or `null`.
6. **Logout did not delete the `homeserver` secret** (and did not reset verification state cleanly).
7. **Key backup was never enabled/checked at startup.** If the backup key was already on the device, `checkKeyBackupAndEnable()` was not called after crypto init.
8. **Key backup restore progress/errors were not surfaced**, and a missing backup key in 4S produced an opaque error.
9. **A newly created recovery key could be lost by navigating away** before the user saved it.
10. **No safety escape hatch** if the recovery key is permanently lost (other than manually deleting IndexedDB).

The new design fixes all of these; details are in §4 and §5.

---

## 3. Architecture after the changes

```
Tauri 2 shell (CSP, keychain, SQLCipher search)
│
├─ Vue 3 + TS + Pinia + Element Plus (RTL, fa)
│  ├─ features/auth, layout, rooms, search, security
│  ├─ stores: session, rooms, timeline, search, verification
│  └─ services/
│     ├─ matrix/
│     │  ├─ client.ts        session, rooms, timeline, send/edit/redact, media flags
│     │  ├─ crypto.ts        E2EE, 4S, recovery, cross-signing, backup, devices
│     │  ├─ cryptoCallbacks.ts   in-memory 4S key cache (never persisted)
│     │  ├─ verification.ts  SAS/emoji verification state machine
│     │  ├─ media.ts         authenticated media -> blob URLs
│     │  ├─ search.ts        index decrypted timeline + search bridge
│     │  └─ util.ts          URL normalization, errors, formatting, highlighting
│     ├─ localSearch.ts      invoke() bridge to Rust search commands
│     └─ secrets.ts          invoke() bridge to the keychain allowlist
│
└─ Rust (src-tauri/src)
   ├─ secrets.rs             keychain allowlist
   ├─ search.rs              SQLCipher + FTS5 + normalization + tests
   └─ lib.rs                 commands + state
```

`matrix-js-sdk` is imported only in `src/services/matrix/*`. Views and stores use the API re-exported from `src/services/matrix/index.ts`.

### 3.1 Service initialisation order

1. Login/restore creates a `MatrixClient` with `cryptoCallbacks` and `verificationMethods: [m.sas.v1]`.
2. `startSync()`:
   - opens/creates the crypto-store key in the keychain;
   - calls `initRustCrypto` with an IndexedDB store and 256-bit key;
   - sets trust-cross-signed devices and device isolation mode;
   - attaches the verification-request listener;
   - calls `checkKeyBackupAndEnable()` if possible;
   - starts sync and resolves on `PREPARED`.
3. The encrypted local-search DB is opened, recent room timelines are indexed, and live event/decryption/redaction listeners are attached.
4. Search failures are non-fatal; the messenger still works and the search page shows the error.

---

## 4. E2EE design and fixes

### 4.1 Key hierarchy used by the client

| Secret | Where it lives | Purpose |
|---|---|---|
| Access token | OS keychain (`access_token`) | Client-server API auth |
| Crypto-store key (`pickle_key`) | OS keychain | Encrypts the IndexedDB rust-crypto store |
| Secret storage key / recovery key | **memory only** for the session; user stores it offline | Encrypts 4S secrets on the server |
| Cross-signing master key | 4S + local crypto store | Root of the account identity |
| Cross-signing self-signing key | 4S + local crypto store | Signs the user's own devices |
| Cross-signing user-signing key | 4S + local crypto store | Signs other users' master keys |
| Key-backup decryption key | 4S + local crypto store | Decrypts Megolm keys from the server backup |
| Device Ed25519/Curve25519 keys | rust-crypto store | Olm device identity |
| Megolm session keys | rust-crypto store + server backup | Message decryption |
| Search DB key | OS keychain, Rust-only | SQLCipher |

The frontend never persists the recovery key. The decode + cache is in `cryptoCallbacks.ts`; the copy is zeroed by `clearSecretStorageKey()` on logout/lock.

### 4.2 Recovery-key setup flow (`setupRecovery`)

Preconditions (hard refusals):

- account already has a default 4S key → refuse, use restore;
- server has a backup but the backup key is not on this device → refuse;
- server has cross-signing keys and the private keys are not local and not in accessible 4S → refuse and ask for SAS verification first. The server check is performed directly and a failed `/keys/query` aborts the operation (to avoid replacing an identity based on a failed check).

Then:

1. `createRecoveryKeyFromPassphrase()` generates a random 32-byte key and encoded recovery key.
2. `setSecretStorageKey(key)` makes it available to the SDK callbacks.
3. `bootstrapCrossSigning({ authUploadDeviceSigningKeys })` creates/uploads cross-signing keys if needed (UIA password).
4. `bootstrapSecretStorage({ createSecretStorageKey, setupNewSecretStorage: true, setupNewKeyBackup })`
   - creates the 4S key and stores cross-signing private keys;
   - creates a new backup version if none exists, stores the backup key in 4S.
5. The SDK's `cacheSecretStorageKey` callback stores the new key id with the key, so all subsequent operations in this session can decrypt.
6. `checkKeyBackupAndEnable()` and `isSecretStorageReady()` verify the result.
7. The recovery key is returned once and shown with a copy button + mandatory “I saved it” checkbox.

If an error happens **after** the 4S key was added (detected by reading the default key id), the key is still returned with `partial: true` and warnings. This is deliberate: the key is already the account default and hiding it would leave the account unrecoverable.

A route-leave guard prevents navigating away from the security page while an unconfirmed key is displayed.

### 4.3 Restore flow (`restoreWithRecoveryKey`)

1. Decode the recovery key (spaces allowed) with `decodeRecoveryKey`; invalid keys produce a clear Persian error.
2. Read the account's default 4S key id. If none → explain that the account has no 4S.
3. Cache the key with that id.
4. **Verify the key before doing long work:** read one stored secret (`m.cross_signing.master`, `m.megolm_backup.v1`, or `m.cross_signing.self_signing`). A wrong key fails the AEAD check immediately and the cache is cleared.
5. If 4S contains all three cross-signing private keys → `bootstrapCrossSigning({})`, which imports them and signs the current device. (This was the missing step in the old code.)
6. If 4S does not contain cross-signing keys but the server does → warn that SAS verification is needed; do not create a new identity.
7. `loadSessionBackupPrivateKeyFromSecretStorage()` → `checkKeyBackupAndEnable()` → `restoreKeyBackup({ progressCallback })`.
8. Progress is shown in stages: verify → cross-signing → backup key → fetch → load keys (n/total) → done.
9. Results and non-fatal warnings are displayed (e.g. missing backup key in 4S, cross-signing keys missing).

The session keeps the 4S key cached after success so that backup/export operations work without asking again. The security page has a “lock” button and logout clears it.

### 4.4 Cross-signing and device trust

- The security page shows master/self-signing/user-signing key ids, local/4S availability, and whether the current device is signed by the owner.
- `crossSignCurrentDevice()` signs the current device with the cached self-signing key.
- Device verification uses SAS/emoji:
  - only `m.sas.v1` is advertised, so another client cannot pick QR and hang;
  - incoming requests are accepted/rejected from a global banner on every page;
  - the emoji comparison is shown in both the banner and the security page;
  - mismatch cancels with the spec's `m.mismatched_sas` behavior and shows a security warning.
- Device list: display name, id, Ed25519/Curve25519 public keys, trust flags, current device badge, rename and delete. Delete uses password UIA.

### 4.5 Key backup

- Status: server version/count/trust, active version, backup-key-on-device.
- Enable backup (when none exists): `resetKeyBackup()` with an unlocked 4S key.
- Restore when the backup key is already on the device: `restoreBackupOnDevice()`.
- Restore from 4S: part of the recovery-key flow.
- Restoring keys causes the SDK to emit `MatrixEventEvent.Decrypted`; the room view refreshes automatically, and the search indexer receives the newly decrypted text.

### 4.6 Destructive reset

`resetEncryption(password, "RESET")` calls the SDK's `resetEncryption` with password UIA. It deletes the current backup, 4S and cross-signing keys and creates a new backup. The UI warns explicitly that old messages become unrecoverable and requires the word `RESET` plus the password. This is the honest recovery path when the recovery key is permanently lost.

### 4.7 Other E2EE behaviour

- `setTrustCrossSignedDevices(true)` (normal Element behavior).
- `AllDevicesIsolationMode(false)` for compatibility; shield/decryption warnings are surfaced instead of silently failing to send. (`OnlySignedDevicesIsolationMode` is the stricter alternative and could be exposed as a setting later.)
- Decryption failures display the SDK's `decryptionFailureReason` and a link to the recovery page.
- No E2EE keys/tokens are logged. Diagnostics contain only booleans, ids, versions and public fingerprints.

---

## 5. Encrypted local search

### 5.1 Why local

Matrix cannot search encrypted room history server-side. Messages are decrypted only on devices that hold the Megolm keys. Therefore search must run on the local, decrypted timeline. The index is a local cache; it never leaves the device and is wiped on logout.

### 5.2 Rust database

`src-tauri/src/search.rs`:

- **SQLCipher** via `rusqlite` feature `bundled-sqlcipher`; FTS5 is enabled in the bundled build.
- The DB key is 32 random bytes generated in Rust, stored in the OS keychain under `matrix-client` / `search_db_key`. It is **not** in the frontend keychain allowlist, so JavaScript cannot read it.
- File: `<app_data_dir>/search.db` (plus WAL/SHM).
- Schema:
  - `messages(rowid, event_id UNIQUE, room_id, sender, sender_name, ts, body, body_norm, msgtype, edited, redacted)`
  - `messages_fts` is an FTS5 external-content table over `messages.body_norm` with `unicode61 remove_diacritics 2`.
  - `AFTER INSERT/UPDATE/DELETE` triggers keep FTS in sync.
  - Indexes on `(room_id, ts)` and `ts`.
- Upserts are idempotent (`ON CONFLICT(event_id) DO UPDATE`), so re-indexing a timeline is safe.
- Redacted messages are deleted from the index by event id.
- WAL + `synchronous=NORMAL` for responsive indexing; `busy_timeout=5s`.
- If the file cannot be decrypted with the current key (keychain reset/corruption), the index is deleted and rebuilt. It is derived data, so this is safe.
- `search_reset` closes the connection, deletes DB/WAL/SHM and the keychain key. Called on logout.

### 5.3 Persian/Arabic normalization

`normalize_persian()` is applied to both indexing and querying:

| Input | Normalized |
|---|---|
| Arabic yeh `ي`, alef maksura `ى`, yeh with hamza `ئ` | Persian yeh `ی` |
| Arabic kaf `ك` | Persian kaf `ک` |
| teh marbuta `ة` | heh `ه` |
| alef variants `آ أ إ ٱ ٲ ٳ` | `ا` |
| waw with hamza `ؤ` | `و` |
| tatweel `ـ` | removed |
| Arabic diacritics U+064B–U+065F, U+0670 | removed |
| ZWNJ/ZWJ/bidi marks/BOM | removed |
| Persian digits `۰–۹` and Arabic-Indic `٠–٩` | ASCII `0–9` |
| whitespace runs | single space |
| Latin letters | lowercased |

FTS5 `unicode61` handles token boundaries. ZWNJ is removed for indexing, so «می‌خواهم» is indexed as «میخواهم». A user typing «می خواهم» is handled by the query builder: for multi-word input it builds both `("می" AND "خواهم"*)` and `("میخواهم"*)`, so all three forms match.

### 5.4 Query construction and injection safety

`fts_query()`:

- normalizes input;
- drops tokens without alphanumeric characters;
- quotes every token, doubling embedded `"` so FTS operators (`NEAR`, `OR`, `*`, `^`, `:`) are treated literally;
- adds a prefix wildcard to the last token for type-ahead;
- ORs the AND-group with the joined-token variant for ZWNJ/compound words.

Examples:

- `foo" OR bar` becomes a safe quoted expression; it cannot escape into SQL or FTS syntax.
- `دنی` matches `دنیا` (prefix).
- `123` matches `۱۲۳` and `١٢٣`.
- `كتاب` matches `کتاب`.

Result query uses `snippet(messages_fts, 0, '<mark>', '</mark>', '…', 24)` and `bm25()` ranking. Snippets are rendered by splitting on the literal markers into text nodes in Vue — no `v-html`. Stored message bodies are never interpreted as HTML.

### 5.5 Indexing lifecycle

Frontend `services/matrix/search.ts`:

- On startup, opens the DB and indexes the currently loaded timeline of joined rooms.
- Live `RoomEvent.Timeline` → index the event (remote echo only; local echoes have no event id).
- `MatrixEventEvent.Decrypted` → index the now-readable message.
- Edit (`m.replace`) → re-index the original event id (the SDK already replaced its content).
- `RoomEvent.Redaction` → send the redacted event id; the Rust side deletes it.
- Leaving/being banned → delete that room's rows.
- In-memory fingerprints avoid re-sending unchanged messages; the map is bounded and clears on logout.
- The room menu has “Index history” which paginates up to 500 messages (bounded) and indexes them; UTD events are skipped and indexed later when decrypted.

### 5.6 Search UI

`SearchView.vue`:

- 320 ms debounced query;
- room filter;
- result count and query time (`tookMs` from Rust);
- highlighted snippet, room name, sender, timestamp;
- “more” pagination;
- click → opens the room at that event (RoomView scrolls and flashes the event);
- index size/message count and a clear explanation that only locally decrypted messages are searchable.

### 5.7 Known search limitations

- Only messages loaded/decrypted on this device are indexed. The room “index history” action extends this in bounded batches; there is no full-history background backfill of every room yet.
- The index stores the original body plus a normalized copy, so it is roughly 2× raw text (the original SR6 target was ≤1.5×). This is documented rather than hidden.
- No Persian stemmer (FTS5 has no Persian stemmer); normalization + prefix search is used.
- Search is local only; no server-side encrypted-room search (impossible on Synapse for E2EE rooms).
- FTS5 `snippet()` shows the normalized text; Persian variants may be displayed in normalized form in the snippet. The full original body is shown below it.

---

## 6. UI changes

### 6.1 App shell

- `MainLayout.vue`: persistent 320px room sidebar + main pane; verification banner overlay.
- `RoomsView.vue` is now the sidebar: brand/user menu, new chat/join, local search entry, All/Unread/Invites filters, avatars, last message, time, unread/highlight badges, encryption lock, invite accept/decline, sync status, index statistics, logout with recovery warning.
- `WelcomeView.vue`: security/search/account summary and tips.

### 6.2 Login

- Homeserver discovery through `.well-known`; HTTPS enforcement with loopback exception.
- Clear Persian error mapping (wrong password, expired token, rate limit, server error, network).
- No token persistence in web storage; explanation shown.
- Enter submits.

### 6.3 Room

- Header with room avatar/name/topic, member count, DM/encryption indicators.
- Timeline with day separators, grouped sender avatars, sender/time, edit marker, pending marker, lock marker.
- Encrypted UTD boxes with reason and recovery hint.
- Images via authenticated media; file cards with download; audio/video/file types.
- Own-message menu: edit / redact.
- Load older with scroll-position preservation; jump-to-newest button.
- Typing indicator, read receipts, auto mark-read when at bottom.
- Room menu: invite, members, index history, mark read, leave.
- Composer: Enter sends, Shift+Enter newline, typing notifications.
- Member dialog, invite dialog, edit dialog, index progress dialog.
- Search-in-room entry.

### 6.4 Security

- Four status cards (device, 4S, cross-signing, backup).
- Recovery section with setup/restore/unlock/backup-only states, one-time key display, copy, confirmation checkbox, route-leave guard, progress, warnings.
- SAS verification section with incoming/ready/SAS/done/cancelled states.
- Device list with fingerprints, verify, rename, delete.
- Advanced: own device fingerprints, diagnostics, search DB stats, destructive reset.

### 6.5 Media

`services/matrix/media.ts`:

- Builds the MSC3916 authenticated media URL, fetches with `Authorization: Bearer …` inside the service, returns a blob URL. The token never reaches the DOM.
- Falls back to the legacy media endpoint if the authenticated endpoint is unavailable.
- LRU-ish cache of 200 object URLs, revoked on cache clear/logout.
- Avatars (`MxcAvatar`) and attachments (`MxcImage`) use this.

---

## 7. Security hardening

- **CSP** updated: `script-src 'self' 'wasm-unsafe-eval'`, no inline scripts/eval; `style-src` allows Element Plus inline styles; `connect-src` allows HTTPS homeservers, loopback (any port), Tauri IPC and dev HMR websockets; `img/media/font` restricted; `object-src`, `base-uri`, `frame-ancestors` locked down.
- **Keychain allowlist** remains minimal: `access_token`, `user_id`, `device_id`, `homeserver`, `pickle_key`. `search_db_key` was deliberately removed from the frontend allowlist.
- **No localStorage/sessionStorage** for tokens or keys.
- **Logout**: stop sync → clear encrypted crypto store → delete keychain secrets → delete search DB+key → clear media blob cache → clear stores.
- **Safe rendering**: message bodies are text nodes; FTS snippets are split into text nodes; no `v-html`; links are not auto-rendered as HTML. `isSafeLink` only allows http/https/mailto.
- **URL validation**: remote homeservers must be HTTPS; HTTP only for loopback; embedded credentials rejected.
- **No secrets in logs**: no token/key logging; security diagnostics only public ids/fingerprints.
- **Tauri capabilities** remain `core:default`; app commands are registered explicitly in Rust.

---

## 8. Files added / changed

### Frontend

| File | Change |
|---|---|
| `src/services/matrix/client.ts` | Rewritten session/rooms/timeline/media flags; fixed SDK event enums; rich messages; create/join/leave/invite; edits/redactions; receipts/typing; logout cleanup |
| `src/services/matrix/crypto.ts` | Rewritten E2EE/4S/recovery/backup/cross-signing/devices/diagnostics/reset |
| `src/services/matrix/cryptoCallbacks.ts` | New in-memory 4S key cache + correct key-id selection |
| `src/services/matrix/verification.ts` | New SAS/emoji verification state machine |
| `src/services/matrix/media.ts` | New authenticated media → blob URL cache |
| `src/services/matrix/search.ts` | New indexing lifecycle + search bridge |
| `src/services/matrix/util.ts` | New URL/error/format/highlight helpers + tests |
| `src/services/matrix/index.ts` | Public API + sync/logout orchestration |
| `src/services/localSearch.ts` | New Tauri search bridge |
| `src/services/secrets.ts` | Minimal allowlist |
| `src/stores/session.ts` | Homeserver/restoring state |
| `src/stores/rooms.ts` | Live refresh, filters, counts, actions, clear |
| `src/stores/timeline.ts` | Rich timeline, typing, edit/redact, search indexing |
| `src/stores/search.ts` | New search state |
| `src/stores/verification.ts` | New verification UI state |
| `src/features/layout/MainLayout.vue` | New app shell |
| `src/features/auth/LoginView.vue` | Rewritten |
| `src/features/rooms/RoomsView.vue` | Rewritten as sidebar |
| `src/features/rooms/WelcomeView.vue` | New |
| `src/features/rooms/RoomView.vue` | Rewritten |
| `src/features/search/SearchView.vue` | New |
| `src/features/security/RecoveryView.vue` | Rewritten |
| `src/components/MxcAvatar.vue` | New |
| `src/components/MxcImage.vue` | New |
| `src/components/MessageItem.vue` | New |
| `src/components/VerificationBanner.vue` | New |
| `src/router/index.ts` | Nested routes, restore guard, redirects |
| `src/App.vue`, `src/main.ts`, `src/styles.css`, `index.html` | RTL/theme/app shell |

### Rust

| File | Change |
|---|---|
| `src-tauri/src/search.rs` | New SQLCipher+FTS5 engine, normalization, commands, tests |
| `src-tauri/src/secrets.rs` | `search_db_key` kept out of frontend allowlist; tests |
| `src-tauri/src/lib.rs` | Search state + 7 search commands |
| `src-tauri/Cargo.toml` | `rusqlite` (bundled SQLCipher), `serde`, `rand` |
| `src-tauri/tauri.conf.json` | CSP for homeservers/HMR/media, larger window |
| `src-tauri/capabilities/default.json` | Documentation only; still minimal |

### Docs

| File | Change |
|---|---|
| `README.md` | New: run/test/security/limitations |
| `docs/PROGRESS.md` | This document |
| `docs/PROJECT.md` | Updated current status and search/E2EE notes |
| `docs/EVALUATION.md` | Pre-registered criteria kept; results can be filled during manual testing |

---

## 9. Testing performed

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx vue-tsc --noEmit` | Pass |
| Production build | `npm run build` | Pass (Vite build, WASM asset emitted) |
| Frontend unit tests | `npm test` | 19/19 pass (2026-11-29) |
| Rust tests | `cargo test --manifest-path src-tauri/Cargo.toml --lib` | pass |
| Rust compile | `cargo check --manifest-path src-tauri/Cargo.toml` | pass; SQLCipher/OpenSSL vendored variant verified |
| SQLCipher key enforcement | `search::tests::rejects_wrong_key` | Wrong key → `file is not a database` |
| Persian normalization / FTS | `search::tests::indexes_and_searches` | yeh/kaf/ZWNJ/digits/prefix/edit/redaction/room filter pass |
| Tauri dev startup | `npm run tauri dev` with the WebKit workaround below | Window loads, rooms sync, encrypted voice plays |
| Login page rendering | Headless Firefox against Vite | Renders correctly (`docs/screenshots/login.png`) |
| Live login | Synapse `localhost:8008`, `admin`/`admin` | Pass (also on a second account) |
| Encrypted voice | fake microphone → encrypted upload → send → play | Pass; playback advanced and duration was correct |
| Received voice | second account → Synapse `m.audio` → app | Pass |
| Settings | display name save and avatar upload/removal | Pass |
| Security UI | two tabs, advanced tools under sessions, key export/import dialog | Pass |
| In-app notification | second account message while another room was active | Pass (`Notify Room` toast) |
| Tauri blank-window workaround | `WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1` | Required on this host's WebKitGTK/EGL setup |

Frontend tests cover homeserver normalization/discovery fallback, error mapping, snippet marker parsing, initials/truncation, safe link schemes, attachment encryption/decryption, and passphrase-encrypted key-export envelopes.

Rust tests cover normalization, safe FTS query construction, indexing/search/ranking/snippets, prefix and digit handling, edit updates, redaction removal, room filtering, clearing a room, and wrong-key rejection.

### What still needs a real second client

- SAS/emoji verification and QR scanning against Element Web.
- Recovery-key restore on a genuinely separate device after a complete app-data wipe.
- Cross-device key sharing after a device joins an already-encrypted room.
- OS notification delivery on the user's actual desktop (the in-app toast and plugin path were tested; notification daemons vary).
- Visual review on the user's real monitor and DPI.

---

## 10. Synapse-specific notes

- The client uses the standard Client-Server API over HTTPS (or HTTP for localhost). Synapse must send CORS headers for the Tauri WebView origin; the default Synapse CORS configuration allows client API access. If not, configure `cors` / reverse proxy headers.
- Password login requires `m.login.password` to be enabled. SSO/MAS-only accounts cannot use this login page.
- Key backup and cross-signing work on standard Synapse (the local server reports `org.matrix.e2e_cross_signing`).
- Authenticated media (MSC3916) is preferred; if disabled, the client falls back to the legacy media endpoint. Both are fetched with the access token where appropriate.
- Registration is not needed by the client. For a local test account, use the Synapse admin tooling (`register_new_matrix_user`), not the app.

### Recommended manual test with Synapse

1. `npm run tauri dev`, log in with a test account.
2. Open **Security**:
   - if the account is new: create a recovery key, copy it, confirm, restart the app, log in, and restore with the key;
   - if the account already has 4S: enter the recovery key and confirm cross-signing/backup status.
3. In Element Web (same account), start **Verify with emoji**; accept in the app; compare emoji; confirm. The app should show the device as verified and cross-signed.
4. Send a message in an encrypted room from Element; confirm decryption and local search hit.
5. Edit and redact a message; confirm search updates (edit) and removes (redact).
6. Restart the app; confirm the session restores from keychain and search still works.
7. Logout; confirm the security page is inaccessible, search DB is gone, and a new login starts fresh.

---

## 11. Remaining work / recommended next steps

1. **QR verification** (`m.qr_code.show.v1` / `scan.v1`) and camera scanning. SAS is complete; QR needs a scanner UI and a QR decoder. The client deliberately advertises SAS only.
2. **Encrypted room-key export/import** — implemented in the final pass (PBKDF2 + AES-256-GCM, Rust save command, Element-style UI).
3. **Notifications** — implemented in the final pass (Tauri notification plugin, permission handling, window-focus logic, privacy-preserving text, and in-app toasts).
4. **Full-history search backfill**: background pagination with a budget and progress, instead of the per-room 500-message action.
5. **Search index size**: drop the duplicated normalized column using contentless FTS5 (`contentless_delete=1`) + custom snippets, targeting the ≤1.5× criterion.
6. **SSO/MAS login** and token refresh support (the client intentionally does not request refresh tokens).
7. **Sliding sync** for large accounts (Synapse support depends on deployment).
8. **Localization**: the UI is Persian-only; extract strings for future locales. Estedad and Vazirmatn are bundled in `src/assets/fonts`.
9. **Settings**: profile (name/avatar) and notification privacy are implemented; device isolation mode, cache/media retention, and auto-lock remain.
10. **App lock / idle timeout** and optional OS-keychain unlock prompt.
11. **Performance measurement**: fill in the pre-registered P1–P5 and SR1–SR8 numbers from `docs/EVALUATION.md` on the reference machine.
12. **Code signing / auto-update** for distributable Tauri bundles.
13. **Background sync/notifications when the window is closed** (currently out of scope by design).

---

## 12. Manual test checklist (short)

- [ ] Login to Synapse with correct and wrong credentials; verify error messages.
- [ ] Create encrypted room; send/receive between two accounts.
- [ ] Verify device via Element SAS; check emoji and trust state.
- [ ] Create recovery key; confirm it is displayed once and guarded on leave.
- [ ] Log in on a second device; restore with recovery key; history decrypts.
- [ ] Enable key backup; check version/trust/active status.
- [ ] Delete a device; confirm it cannot read new messages.
- [ ] Search Persian variants (ي/ی, ك/ک, ZWNJ, digits), edit/redact a result.
- [ ] Restart app; session/crypto/search persist.
- [ ] Logout; keychain, IndexedDB and search DB are cleared.

---

## 13. Design decisions and trade-offs

- **Vue/Pinia service layer rather than moving E2EE to Rust:** matrix-js-sdk is the supported path for Matrix E2EE (Olm/Megolm, 4S, cross-signing). The Rust side is used where it adds clear value: OS keychain and encrypted full-text search. A matrix-rust-sdk rewrite would be a larger project and is out of scope.
- **Memory-only recovery key:** the SDK needs it repeatedly during a session, but persisting it would defeat its purpose. The cache is cleared on logout/lock; the user is forced to acknowledge saving it.
- **SQLCipher in Rust rather than IndexedDB:** SQLCipher + FTS5 gives real full-text features (bm25, snippets, prefix, Persian normalization) and a key that never enters JS. IndexedDB FTS is not available natively.
- **External-content FTS5 with a normalized column:** simpler and less error-prone than contentless FTS for snippets; the trade-off is storage size.
- **AllDevicesIsolationMode(false):** compatibility with existing Matrix users; strict isolation can silently prevent key sharing. The UI exposes decryption warnings instead. This is a candidate setting.
- **Non-fatal search:** a keychain/search failure must not block messaging. The UI surfaces the error and allows retrying.

---

## 14. Conclusion

The client now has a coherent desktop UI, a complete E2EE management surface, voice messages, desktop/in-app notifications, a configurable profile, and an encrypted local search engine with correct Persian/Arabic handling. The recovery-key path was reworked with safety preconditions, key verification before restore, cross-signing import, backup progress, one-time key UX, encrypted key export/import, key recovery rotation, and a destructive reset escape hatch. The remaining gaps are documented explicitly rather than hidden; the most important next step is a real two-device SAS/backup test against the user's Synapse.


---

## 15. Final pass — voice, settings, notifications and key export

This pass completed the items that were previously listed as future work.

### 15.1 Voice messages

- Recording uses `MediaRecorder` with `audio/ogg;codecs=opus`, WebM/Opus and MP4/AAC fallbacks; the UI shows elapsed time and supports cancel/send.
- Uploaded files use the same `m.audio` event shape with `info.duration` and `org.matrix.msc3245.voice` / `org.matrix.msc1767` markers.
- Encrypted rooms encrypt the attachment client-side (AES-CTR EncryptedFile v2) before upload; the key travel in the event content, not the media endpoint.
- Playback resolves the authenticated media endpoint (falling back to legacy media), decrypts if necessary, creates a blob URL, and uses a custom player with play/pause and a seek slider.
- A live test recorded a fake microphone in an encrypted room, sent it, and played it back (`readyState=4`, duration 3.456 s, `currentTime` advancing, pause button shown). A second account sent an unencrypted voice message through Synapse; the receiver rendered and played it in both Firefox and Tauri WebKit. The earlier “cannot listen” report was reproduced as the old thumbnail-endpoint bug; `fetchMediaBlob()` now only requests `/thumbnail` when a width/height exists and otherwise downloads the original.

### 15.2 General settings

- New `/settings` page with three tabs: profile, notifications, about.
- Display name save through `setDisplayName`; avatar upload/remove through `uploadContent` + `setAvatarUrl`.
- The sidebar profile reads the session store profile so the name/avatar update immediately.
- Notification preferences are persisted in `localStorage` (preference only, never tokens/keys): enable/disable and preview text.
- Account ID, homeserver and device ID are shown read-only.

### 15.3 Notifications

- `tauri-plugin-notification` with microphone/notification permission handling and capabilities.
- Tauri window focus is tracked; OS notification only when the window is not focused. While focused, an Element Plus toast shows the room and sender, and clicking it opens the room.
- Preview text can be disabled; encrypted decryption failures are shown as a neutral “encrypted message”.
- Throttling per room (1.5 s), live-event filtering, self-sent filtering, and replace/redaction filtering.
- Logout stops the listener; a missing notification daemon never affects messaging.

### 15.4 Element-like encryption options

- The independent “Advanced” tab was removed. Diagnostics and public device keys live in a collapsible section under Sessions; reset lives in Encryption.
- Added passphrase-encrypted room-key export and import in **Element's standard megolm export format** (PBKDF2-HMAC-SHA512, AES-256-CTR, HMAC-SHA256, `-----BEGIN MEGOLM SESSION DATA-----`). Element can import this client's export and this client can import Element's export; the previous custom envelope remains importable. The Rust `save_export_file` command writes the `.txt` file to Downloads.
- Added recovery-key rotation (`changeRecoveryKey`) and server key-backup deletion, both with explicit confirmation.
- Imported keys go through the SDK's `importRoomKeys`, so they participate in normal Megolm decryption and backup behavior.

### 15.5 Test results in this pass

| Check | Result |
|---|---|
| `npx vue-tsc --noEmit` | pass |
| `npm test` | 19 tests in 3 files pass (including both key-export formats) |
| `npm run build` | pass |
| `cargo check --manifest-path src-tauri/Cargo.toml` | pass; SQLCipher/OpenSSL vendored variant verified |
| Tauri `npm run tauri dev` | window renders; encrypted voice playback exercised |
| Headless Firefox + real Synapse | login, encrypted room, record/send/play voice, received voice, settings save, security tabs, export dialog |
| Tauri WebKit on this host | requires `WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1` to avoid a blank EGL surface |

### 15.6 Keyboard/accessibility and RTL

- Root `dir="rtl"`, Element Plus RTL direction, `dir="auto"` on message text and `dir="ltr"` on IDs, keys and fingerprints.
- Icon-only room/settings/security buttons have `aria-label`/`title`; message text is never rendered as HTML.
- Bundled Estedad and Vazirmatn variable fonts avoid a network dependency for Persian text.

### 15.7 Follow-up fixes (post-test feedback)

- **Element Web voice playback**: the `EncryptedFile` `iv` and `hashes.sha256` fields were padded base64. The Matrix spec requires **unpadded** base64; Element's decryptor rejected the attachment while this client (which tolerated padding) could still play it locally. Both fields now use unpadded base64, and the attachment test asserts no `=` remains. Old voice events already written with padded metadata cannot be repaired in place; send a new voice message after updating.
- **Notification preview**: encrypted events emitted a first timeline notification before decryption with a generic body; the per-room 1.5 s throttle then suppressed the decrypted notification with the real text. Notifications now wait for readable content (or a real decryption failure) before firing, and the test-notification body follows the preview toggle.
- **Any-file upload**: the old audio-only composer button was replaced with a paperclip that accepts any file type. Images carry `w`/`h`, audio/video carry `duration`, and everything goes through the same encrypted upload path. `m.image`, `m.video`, `m.audio` (non-voice) and `m.file` are selected by MIME type.
- **Undecryptable messages**: the security page explains the likely cause based on backup/cross-signing state, and each failed message has a **تلاش دوباره** action (`decryptEventIfNeeded`). This is a retry after restoring a key/verifying a device, not a substitute for having the key.
- **Diagnosis**: the common causes are (a) this device was never verified/cross-signed, so senders using “only verified devices” withhold keys; (b) the server key backup exists but its decryption key is not on this device (restore with the recovery key); (c) the message predates this device and is not in a backup; (d) the account has no cross-signing/backup at all. A message sent *before* this device joined can only be recovered from a key backup or a key export from a verified device.

### 15.8 New-Synapse regression follow-up

- **Own-message notifications**: outgoing Matrix events first appear as local echoes, whose sender is not always populated. Notifications now ignore any event with `event.status !== null` and any event with an empty sender or the current user's ID. The room-focus check is unchanged.
- **Media fallback**: the legacy media endpoint is now also tried **with** the access token before the unauthenticated attempt. Newer Synapse deployments can require authenticated media on both endpoints.
- **Voice regression check**: after recreating Synapse, an encrypted-room voice message was recorded and played back successfully in the browser harness (duration 2.464 s, playback advanced, no player error). The remaining Element Web compatibility fix is the unpadded `iv`/hash metadata described in §15.7; old media events cannot be edited.

### 15.9 Third follow-up — own notifications, voice WAV, delete chat

- **Own notifications:** outgoing events are now registered by event ID (`rememberOwnEvent`), and notification filtering rejects: local echoes (`status !== null`), missing sender, current user, and any event ID sent by this device. This is a second, independent layer on top of the sender check.
- **Voice playback code 4:** recordings are decoded with Web Audio and re-encoded as 16-bit mono WAV at 16 kHz before upload. WAV is supported by WebKitGTK/GStreamer, Chromium and Firefox, avoiding MediaRecorder containers/codecs that one of the clients cannot play. If decoding fails, the original recording is sent rather than lost.
- **Delete chat:** added to the room’s **بیشتر** menu and to each room row’s per-room menu. Delete performs leave (if needed) + `forget`, then removes the row and navigates home if it was active. Leave remains a separate action.

### 15.10 Public room links and join-by-link

- Public room creation now sends `room_alias_name` (a readable ASCII slug plus a short random suffix) so the server can create `#alias:server`.
- The room header has a **لینک اتاق** action and the room menu has the same; a dialog shows the `https://matrix.to/#/...` link, the alias, and a copy button with a WebKit `execCommand` fallback.
- The join dialog accepts `https://matrix.to/#/...`, `matrix:r/...`, `matrix:roomid/...`, `#alias:server` and `!room:server`. The parser strips `?via=` and decodes URL-encoded links.
- Creation waits for the room to reach sync, so the share link and encryption state are available immediately; invite-only rooms fall back to a room-ID link.

### 15.11 Packaging

Cross-platform instructions are in `docs/BUILD_AND_INSTALL.md`. `rusqlite` now uses
`bundled-sqlcipher-vendored-openssl` so the same source compiles without a system OpenSSL
on Linux, macOS and Windows (Windows requires the vendored variant). Build on each target
OS with `npm run tauri build`; Tauri does not reliably cross-compile the desktop bundles.
