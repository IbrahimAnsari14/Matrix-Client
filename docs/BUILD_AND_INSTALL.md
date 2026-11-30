# Building and installing Matrix Desktop

This guide explains how to produce installable files for Windows, macOS, Debian/Ubuntu
and Fedora/RHEL, and how to install them on another device.

Tauri builds are **native**: a Windows installer must be built on Windows, a macOS app on
macOS, and a Linux package on Linux. Cross-compiling the whole desktop bundle from one OS
to another is not supported reliably. Use one build machine per OS, a CI matrix, or a VM.

---

## 1. What file do you get?

| Target | Files produced by a normal Tauri release build |
|---|---|
| Windows 10/11 | `.msi` (WiX) and/or `.exe` (NSIS installer) |
| macOS | `.dmg` (contains `.app`) |
| Debian / Ubuntu | `.deb` |
| Fedora / RHEL / openSUSE | `.rpm` |
| Other Linux distributions | `.AppImage` (portable) |

The exact output folder is:

```text
src-tauri/target/release/bundle/
  deb/
  rpm/
  appimage/
  msi/       (on Windows)
  nsis/      (on Windows)
  dmg/       (on macOS)
  macos/     (on macOS)
```

Run the build on each OS with the same source tree.

---

## 2. Common preparation (all platforms)

Install:

- Node.js 20+ (22 LTS recommended)
- Rust stable (install with `rustup`)
- The Tauri system prerequisites for your OS (below)
- Git or a copy of this project

Then:

```bash
npm ci
npm run typecheck
npm test
```

> `npm run tauri build` runs the frontend build automatically. A release build can
> take several minutes the first time because SQLCipher/OpenSSL and Rust dependencies
> are compiled.

---

## 3. Build on Linux

### Debian / Ubuntu build prerequisites

```bash
sudo apt update
sudo apt install -y \
  build-essential curl wget file pkg-config \
  libwebkit2gtk-4.1-dev libgtk-3-dev \
  libayatana-appindicator3-dev librsvg2-dev \
  libssl-dev openssl perl \
  rpm
```

`rpm` is only needed if you also want the Fedora/RHEL `.rpm` file. Remove it from the
command if you only build `.deb` and `.AppImage`.

### Fedora / RHEL build prerequisites

```bash
sudo dnf install -y \
  gcc gcc-c++ make curl wget file openssl-devel pkgconf-pkg-config \
  webkit2gtk4.1-devel gtk3-devel \
  libappindicator-gtk3-devel librsvg2-devel \
  rpm-build perl
```

Package names differ slightly between RHEL versions; use `dnf search webkit2gtk` if needed.

### Build commands

On Debian/Ubuntu:

```bash
npm ci
npm run tauri build -- --bundles deb,appimage
```

On Fedora/RHEL:

```bash
npm ci
npm run tauri build -- --bundles rpm,appimage
```

To build all three on a machine that has all tools:

```bash
npm run tauri build -- --bundles deb,rpm,appimage
```

### Install the Linux files

Debian/Ubuntu:

```bash
sudo apt install ./Matrix*_amd64.deb
```

If dependency resolution asks for confirmation:

```bash
sudo apt -f install
```

Fedora/RHEL:

```bash
sudo dnf install ./Matrix*.rpm
```

AppImage:

```bash
chmod +x Matrix*.AppImage
./Matrix*.AppImage
```

On systems without FUSE:

```bash
./Matrix*.AppImage --appimage-extract-and-run
```

The `.deb`/`.rpm` packages install a menu entry and application icon. The AppImage is a
single portable file but still uses the system WebKitGTK and GStreamer libraries.

### Linux runtime libraries

For audio and notifications, a normal desktop installation already has most of them. If
voice messages do not play, install GStreamer’s base/good/bad plugins:

```bash
# Debian/Ubuntu
sudo apt install gstreamer1.0-plugins-base gstreamer1.0-plugins-good \
  gstreamer1.0-plugins-bad gstreamer1.0-libav

# Fedora/RHEL
sudo dnf install gstreamer1-plugins-base gstreamer1-plugins-good \
  gstreamer1-plugins-bad-free gstreamer1-libav
```

---

## 4. Build on Windows

### Prerequisites

- Windows 10/11 x64.
- **Microsoft C++ Build Tools** with the “Desktop development with C++” workload.
- **WebView2 Runtime** (normally included with Windows 10/11; otherwise install the
  Evergreen Runtime from Microsoft).
- Rust stable via `rustup` (MSVC toolchain).
- Node.js 20+.
- Perl (Strawberry Perl or Git for Windows Perl) because SQLCipher vendors OpenSSL.

### Build

Open **x64 Native Tools Command Prompt for VS**, then:

```powershell
npm ci
npm run tauri build
```

Outputs:

```text
src-tauri\target\release\bundle\msi\Matrix Client_0.1.0_x64_en-US.msi
src-tauri\target\release\bundle\nsis\Matrix Client_0.1.0_x64-setup.exe
```

If you only want one installer:

```powershell
npm run tauri build -- --bundles nsis
npm run tauri build -- --bundles msi
```

### Install on another Windows device

- Copy the `.msi` or `.exe` to the other device.
- Double-click it and follow the installer.
- The per-user installer does not need administrator rights; a machine-wide MSI may.
- The WebView2 runtime is required; Windows 10/11 normally has it.
- An unsigned installer may show a **SmartScreen** warning. For internal use choose
  “More info → Run anyway”; for public distribution, sign the installer with a code-signing
  certificate.

The app stores its login token and local encryption key in **Windows Credential Manager**.

---

## 5. Build on macOS

### Prerequisites

- macOS 12+.
- Xcode Command Line Tools: `xcode-select --install`.
- Rust stable via `rustup`.
- Node.js 20+.
- Optional for universal builds:

```bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin
```

### Build

```bash
npm ci
npm run tauri build
```

Apple Silicon or Intel build, matching the build machine:

```text
src-tauri/target/release/bundle/dmg/Matrix Client_0.1.0_aarch64.dmg
src-tauri/target/release/bundle/macos/Matrix Client.app
```

Universal (Intel + Apple Silicon) build:

```bash
npm run tauri build -- --target universal-apple-darwin
```

### Install on another Mac

1. Open the `.dmg`.
2. Drag **Matrix Client.app** into **Applications**.
3. Open it from Applications.

Unsigned builds are blocked by Gatekeeper. For internal testing, right-click the app →
**Open**, or remove the quarantine flag:

```bash
xattr -dr com.apple.quarantine "/Applications/Matrix Client.app"
```

For distribution outside your own machines, sign and notarize the app with an Apple
Developer ID; otherwise every user will see a security warning.

The app stores its session in **macOS Keychain**.

---

## 6. Building from GitHub Actions (optional)

If you do not have all three operating systems, use a CI matrix. Add a workflow similar
to this one and run it manually:

```yaml
name: Build desktop installers
on: workflow_dispatch
jobs:
  build:
    strategy:
      fail-fast: false
      matrix:
        include:
          - os: ubuntu-22.04
            bundles: deb,appimage
          - os: macos-latest
            bundles: dmg
          - os: windows-latest
            bundles: nsis
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - uses: dtolnay/rust-toolchain@stable
      - name: Linux dependencies
        if: startsWith(matrix.os, 'ubuntu')
        run: |
          sudo apt-get update
          sudo apt-get install -y libwebkit2gtk-4.1-dev libgtk-3-dev \
            libayatana-appindicator3-dev librsvg2-dev patchelf rpm
      - run: npm ci
      - uses: tauri-apps/tauri-action@v0
        with:
          args: --bundles ${{ matrix.bundles }}
      - uses: actions/upload-artifact@v4
        with:
          name: installers-${{ matrix.os }}
          path: src-tauri/target/release/bundle/**/*
```

The action produces downloadable artifacts. Build unsigned test installers first; add
signing secrets later for public releases.

---

## 7. Installing on a second device: account and encryption

Installing the app on another device does **not** copy your messages, keys, or login
session. That is intentional.

On the second device:

1. Install the app.
2. Log in with the same Matrix account and password.
3. Verify the new device from Element Web or an existing verified device using emoji/SAS.
4. If the account has a recovery key, use **امنیت و رمزنگاری → بازیابی با کلید** so the
   new device can read old messages.
5. If the room key backup is missing, use **خروجی سازگار با Element** on a verified
   device and **وارد کردن کلیدها** on the new device.

Never copy the OS keychain, `localStorage`, or the application data directory between
machines. Each device must have its own cryptographic identity.

---

## 8. Troubleshooting releases

### Black/empty Tauri window on Linux

On some NVIDIA/Wayland/WebKitGTK combinations, use software rendering for the build test
or for development:

```bash
WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1 npm run tauri dev
```

This is an environment workaround, not part of the installed package.

### Linux build fails on SQLCipher/OpenSSL

The project uses `rusqlite` with `bundled-sqlcipher-vendored-openssl`, so OpenSSL is
compiled from source. The build needs a C compiler, `make`, Perl and OpenSSL headers.
Install the Linux prerequisites above and retry.

On Windows, install Strawberry Perl and the C++ Build Tools, then run the build from the
“x64 Native Tools” prompt.

### `.rpm` build fails

Install `rpm-build` and `perl`, then:

```bash
npm run tauri build -- --bundles rpm
```

### `.deb` installs but the app does not start

Run it from a terminal to see the error:

```bash
matrix-client
```

Install missing WebKitGTK runtime packages and GStreamer codecs as shown above.

---

## 9. Version and application identity

The current bundle identifier is `ir.example.matrixclient` and the product name is
`Matrix Client`. Before publishing, change them in `src-tauri/tauri.conf.json` to values
you control (for example `com.yourcompany.matrixdesktop`). Update the version in both
`package.json` and `src-tauri/tauri.conf.json` for each release.
