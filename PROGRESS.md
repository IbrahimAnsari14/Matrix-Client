# Matrix Desktop — live test notes

This file is a short record of the final manual verification. The full design/implementation
report is in [`docs/PROGRESS.md`](docs/PROGRESS.md); the friendly Persian guide is
[`docs/USER_GUIDE.md`](docs/USER_GUIDE.md).

## Environment

- Synapse: `http://localhost:8008`
- Test account: `@admin:localhost` / password `admin`
- Second test account: `@voicebot:localhost` (temporary; used to send a received voice message)
- The local server's `server_name` is `localhost`; older notes that mention
  `@admin:matrix.local` came from a different local database/config.
- `.well-known/matrix/client` returns 404, so the app falls back to the entered homeserver.
- Tauri window rendering on this host needs software WebKit:
  ```bash
  WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1 npm run tauri dev
  ```
  Without those flags the WebKitGTK EGL surface was blank (environment issue, not a frontend
  exception).

## Passed checks

| Area | What was tested | Result |
|---|---|---|
| Login | `admin` / `admin`, homeserver `http://localhost:8008` | pass |
| Room list | rooms sync, filters, active room, unread previews | pass |
| Encrypted room | create room with encryption, lock notice, encrypted composer | pass |
| Voice (sender) | fake microphone recording → encrypted upload → message → play, seek bar | pass (duration 3.456 s; re-tested after Synapse recreation: 2.464 s, playback advanced) |
| Voice (receiver) | second account sent `m.audio` to an unencrypted room → app opened and played it | pass |
| Settings | `/settings` routed page, display name save, avatar UI, notification tabs | pass |
| Security | sessions/encryption tabs, advanced tools moved under sessions, key export/import UI, reset/backup options | pass |
| Notifications | in-app toast path and OS plugin wiring; preview privacy toggle | code path verified; OS daemon availability varies |
| Local search | SQLCipher/FTS5 unit tests and Persian normalization | pass |
| Key export crypto | PBKDF2 + AES-256-GCM round trip, wrong passphrase, invalid envelope | 3 tests pass |
| Type check | `npx vue-tsc --noEmit` | pass |
| Frontend tests | `npm test` | 19 passed |
| Production build | `npm run build` | pass |
| Rust check | `cargo check --manifest-path src-tauri/Cargo.toml` | pass |

The voice bug reported by the user was the old `fetchMediaBlob()` path: passing
`method: 'scale'` without dimensions caused Synapse to reject the request with
`Missing required integer query parameter width`. The current code asks for a
thumbnail only when a width/height exists and otherwise downloads the original.
Sender and receiver playback were both re-tested after that change.

## Test artifacts

The temporary Synapse rooms (`Voice Test`, `E2E Voice …`, `Voice Receive`, `Notify Room`)
and the `@voicebot:localhost` test account were removed after the test run. The local
`.e2e/` directory (headless Firefox profile, test scripts, logs) was also deleted.
The screenshots that remain under `docs/screenshots/` are the copies referenced by
`README.md`.

No access tokens or recovery keys are stored in this file.

## Latest follow-up (third pass)

- Own notifications: local echoes (`status !== null`), empty senders, own user IDs and all locally sent event IDs are rejected; event IDs are registered by the send functions.
- Voice: recordings are decoded and re-encoded as 16-bit mono WAV before upload, so WebKitGTK and Element Web do not depend on the MediaRecorder container. Old voice events remain unchanged.
- Chats: **حذف گفتگو** is available in the room menu and in each room row’s `...` menu (leave + forget).
- Checks: `vue-tsc` pass, `npm test` 19/19, `npm run build` pass.
