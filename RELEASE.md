# Dayloom Release & Packaging Runbook

This document records the native build commands, signing inputs, expected output paths, and release verification checklist for **Dayloom** (`app.dayloom.planner`, v`0.1.0`).

## 1. Pre-Release Quality & Security Gates

Run from `app/` before packaging any platform target:

```bash
npm ci
npm test
npm run typecheck
npm run build

npm run cargo -- check --locked
npm run cargo -- test
npm run cargo -- clippy --all-targets -- -D warnings
npm run cargo -- fmt --check
```

Security & offline checks:
- Confirm `src-tauri/tauri.conf.json` retains `withGlobalTauri: false` and the `'self'`-only CSP.
- Confirm `src-tauri/capabilities/default.json` retains `"local": true`, `"windows": ["main"]`, and no remote URLs or shell execution permissions.
- Confirm zero secrets, API keys, or cloud endpoints exist in source, logs, or exports.

## 2. Native Build Commands, Signing Inputs & Expected Output Paths

### Android (`.apk` and `.aab`)

- **Host requirements**: JDK 17+, Android SDK (`minSdkVersion: 26`), Android NDK, Rust Android targets (`aarch64-linux-android`, `armv7-linux-androideabi`, `x86_64-linux-android`).
- **Signing inputs (CI secrets / local env, never committed)**:
  - `ANDROID_KEYSTORE_PATH` (or base64-decoded `.jks`/`.keystore`)
  - `ANDROID_KEYSTORE_PASSWORD`
  - `ANDROID_KEY_ALIAS`
  - `ANDROID_KEY_PASSWORD`
- **Build commands**:
  ```bash
  cd app
  npm run tauri -- android init
  npm run tauri -- android build --apk --aab
  ```
- **Expected output paths**:
  - `app/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk`
  - `app/src-tauri/gen/android/app/build/outputs/bundle/universalRelease/app-universal-release.aab`

### iOS (Signed `.ipa`)

- **Host requirements**: macOS runner with Xcode 15+, CocoaPods/SwiftPM, Rust iOS targets (`aarch64-apple-ios`, `aarch64-apple-ios-sim`).
- **Provisioning & signing requirements**:
  - Apple Developer Program membership (`APPLE_DEVELOPMENT_TEAM`)
  - Distribution certificate (`.p12` + password) installed in Keychain
  - App ID `app.dayloom.planner` with matching provisioning profile (`.mobileprovision`)
  - App Store Connect API key (`APPLE_API_KEY`, `APPLE_API_ISSUER`) for automated export/upload
- **Build commands**:
  ```bash
  cd app
  npm run tauri -- ios init
  npm run tauri -- ios build --export-method app-store-connect
  ```
- **Expected output path**:
  - `app/src-tauri/gen/apple/build/arm64/Dayloom.ipa`

### macOS (`.dmg`)

- **Host requirements**: macOS runner with Xcode Command Line Tools, Rust targets (`aarch64-apple-darwin`, `x86_64-apple-darwin`), `minimumSystemVersion: 12.0`.
- **Signing & notarization inputs**:
  - `APPLE_CERTIFICATE` (base64 `.p12`), `APPLE_CERTIFICATE_PASSWORD`
  - `APPLE_SIGNING_IDENTITY` (`Developer ID Application: ...`)
  - `APPLE_ID`, `APPLE_PASSWORD` (app-specific), `APPLE_TEAM_ID` (for `notarytool`)
- **Build command**:
  ```bash
  cd app
  npm run tauri -- build --target universal-apple-darwin --bundles dmg
  ```
- **Expected output path**:
  - `app/src-tauri/target/universal-apple-darwin/release/bundle/dmg/Dayloom_0.1.0_universal.dmg`

### Windows (`.msi` and NSIS `.exe`)

- **Host requirements**: Windows 10/11 runner with MSVC Build Tools, WebView2 runtime, WiX Toolset (for `.msi`), NSIS (for `.exe`).
- **Signing inputs (optional Authenticode)**:
  - Code-signing certificate (`.pfx`) and password configured in CI/signtool
- **Build command**:
  ```bash
  cd app
  npm run tauri -- build --bundles msi,nsis
  ```
- **Expected output paths**:
  - `app/src-tauri/target/release/bundle/msi/Dayloom_0.1.0_x64_en-US.msi`
  - `app/src-tauri/target/release/bundle/nsis/Dayloom_0.1.0_x64-setup.exe`

## 3. Post-Publication Release Verification

After the release harness publishes artifacts and tags the public repository:

1. Download each published artifact from the public release URL:
   - Android `.apk` / `.aab`
   - iOS `.ipa`
   - macOS `.dmg`
   - Windows `.msi` / `.exe`
2. Verify SHA-256 checksums against the release `SHA256SUMS.txt`:
   ```bash
   sha256sum -c SHA256SUMS.txt
   ```
3. Confirm HTTP `200` (or redirect to CDN `200`) on every public artifact link and verify clean install/launch on each target OS.

## 4. Outstanding External Gates

- **Native platform runners**: Android SDK/NDK, macOS/iOS Xcode, and Windows WiX/NSIS toolchains are not present on the Linux build lane; native builds must run on their respective CI runners.
- **Signing credentials & provisioning**: Release keystore (Android), Apple Developer certificates/provisioning profile (iOS/macOS), and Windows Authenticode certificate must be injected by the release harness.
- **Physical/emulator device verification**: Install/launch, 360px/1280px visual checks, native share sheet/PDF export, and two-device LAN room-code pairing must be executed on target devices.
- **Post-publication link & checksum check**: Public artifact URLs and `SHA256SUMS.txt` verification can only run after the harness publishes the GitHub Release.
