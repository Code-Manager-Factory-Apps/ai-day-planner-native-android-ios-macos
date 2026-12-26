# Dayloom Verification & Device Matrix

## 1. Automated Verification Summary (Linux Build Host)

Executed in `app/` against the integrated workspace:

| Check | Command | Scope | Result |
|---|---|---|---|
| Clean install | `npm ci` | Frontend dependencies (`package-lock.json`) | Passed |
| Unit tests | `npm test` | `src/contracts.test.ts`, `src/domain/time.test.ts`, `src/engine/schedule.test.ts`, `src/storage/storage.test.ts`, `src/components/Timeline.test.tsx` (25 tests) | Passed |
| Integration test | `npx vitest run tests/planner.integration.test.tsx` (with integration include) | `tests/planner.integration.test.tsx` (5 end-to-end scenarios) | Passed |
| Type checking | `npm run typecheck` (`tsc --noEmit`) | Strict TypeScript across `src/` | Passed |
| Production bundle | `npm run build` (`tsc -b && vite build`) | Client bundle output in `dist/` | Passed |
| Rust unit tests | `cargo test --lib` (in `src-tauri/`) | `contracts`, `security`, `lib` (7 tests) | Passed (7/7) |
| Rust persistence integration | `cargo test` (`tests/records.rs` in `src-tauri/`) | `db`, `records`, `rusqlite` | Blocked: `db`/`records`/`rusqlite` not yet wired in `src-tauri/src/lib.rs` & `Cargo.toml` |
| Rust lint & format | `cargo clippy --all-targets -- -D warnings && cargo fmt --check` | `src-tauri/` | Blocked on host (`cargo-clippy` and `cargo-fmt` components not installed) |

## 2. Functional & Responsive Scenario Matrix

| Scenario | Verified Automated Coverage | Device / Viewport Manual Gate | Status |
|---|---|---|---|
| Realistic day (8 tasks + 2 fixed appointments, deadlines, meals, buffers) | `tests/planner.integration.test.tsx`, `src/engine/schedule.test.ts` | 360px phone & 1280px desktop | Automated passed; device UI pending |
| Overflow honesty (excess workload listed in `unscheduled` with estimate & constraint) | `tests/planner.integration.test.tsx`, `src/engine/schedule.test.ts` | 360px phone & 1280px desktop | Automated passed; device UI pending |
| Tweak & replan (invalid move rejection, resize, lock, done, bump, replan from `now`) | `tests/planner.integration.test.tsx`, `src/components/Timeline.test.tsx` | Touch drag vs scroll on mobile; keyboard on desktop | Automated passed; device UI pending |
| Offline persistence & restart (Tier 1 save/reload, export/import bundle) | `tests/planner.integration.test.tsx`, `src/storage/storage.test.ts` | App kill & relaunch in airplane mode | Automated passed; native SQLite attach pending |
| Templates & sample day (`Office day`, `Errand Saturday`, `Household day`, original copy) | `tests/planner.integration.test.tsx`, `src/domain/examples.ts` | Template instantiation & confirm-replace flow | Automated passed; device UI pending |
| Security & offline boundary (CSP, `withGlobalTauri: false`, scoped `main-capability`, origin checks) | `tests/planner.integration.test.tsx`, `src-tauri/src/security.rs` | Inspect packaged WebView origins on each OS | Automated passed; packaged check pending |
| Rotation, resume, clock/timezone change | `subscribeClockResume` in `Timeline.test.tsx` | Physical device rotation, background/resume, TZ shift | Unit passed; physical device pending |
| Export PDF & native share sheet | — | Android ShareSheet, iOS UIActivityViewController, macOS/Windows print-to-PDF | External gate (requires native target build) |
| Serverless P2P room-code pairing & Tier 2 sync | `SharedStorageAdapter` in `tests/planner.integration.test.tsx` | Two physical devices on local LAN, offline queue + unpair | Adapter passed; two-device LAN test pending |

## 3. Native Target Build, Install & Launch Matrix

> [!NOTE]
> The current build host is Linux without Android SDK/NDK, macOS Xcode, or Windows packaging tools. Native binary builds, signing, installation, and launch verification are tracked as explicit external CI/device gates below.

| Target | Artifact Format | Min OS / SDK | Build / Sign / Install / Launch Status | Blocking / External Gate |
|---|---|---|---|---|
| Android | `.apk` (sideload) & `.aab` (Play) | `minSdkVersion: 26` | Not built on Linux host | Android SDK + NDK + JDK + release keystore |
| iOS | Signed `.ipa` | `minimumSystemVersion: 15.0` | Not built on Linux host | macOS runner + Xcode + Apple Developer Team + provisioning profile |
| macOS | `.dmg` (Apple Silicon / Universal) | `minimumSystemVersion: 12.0` | Not built on Linux host | macOS runner + Xcode + Developer ID cert & notarization |
| Windows | `.msi` / `.exe` (NSIS) | Windows 10/11 (x64) | Not built on Linux host | Windows runner + WiX/NSIS + optional Authenticode cert |
