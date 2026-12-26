# Dayloom (`app.dayloom.planner`)

Dayloom is an offline-first native day planner built with **Tauri v2**, **Rust**, **React**, **TypeScript**, and **Vite** for Android, iOS, macOS, and Windows.

## Core Capabilities

- **Brain dump & preferences**: Capture tasks (duration, importance, deadline, work type, fixed appointments) and day preferences (day window, high-energy window, meal break, recovery interval, deep-work limit, buffers, protect first hour).
- **Deterministic on-device scheduling**: Built-in planner in `src/engine/` places high-importance deep work in high-energy windows, preserves fixed appointments, inserts breaks and buffers, explains every block, and reports unscheduled overflow honestly without double-booking.
- **Interactive timeline & live day**: Move, resize, lock, mark done, bump importance, and replan the remainder of the day around the current time.
- **Offline-first & serverless**: No accounts, no external AI APIs, no calendar integrations, and no cloud databases.
- **Swappable 4-tier storage**:
  - **Tier 1 (default)**: App-private local persistence behind `StorageAdapter<T>` (`src/storage/local.ts`).
  - **Tier 2**: Explicit opt-in peer replication for selected days (`src/storage/shared.ts`).
  - **Tiers 3–4**: Unconfigured extension points.

## Security & Trust Boundaries

- Strict Tauri v2 CSP in `src-tauri/tauri.conf.json` (`default-src 'self'`, `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`).
- `withGlobalTauri: false` and scoped `main-capability` (`src-tauri/capabilities/default.json`) bound to `"local": true` and `windows: ["main"]`.
- Rust IPC origin and window validation (`src-tauri/src/security.rs`) rejecting untrusted origins and out-of-range inputs.
- Bundled application icons (`src-tauri/icons/`) across desktop and mobile targets.

## Development & Verification Commands

Run all commands from `app/`:

```bash
# 1. Install frontend dependencies
npm ci

# 2. Frontend unit tests, strict typecheck, and production build
npm test
npm run typecheck
npm run build

# 3. Rust backend tests, lint, and formatting
npm run cargo -- check --locked
npm run cargo -- test
npm run cargo -- clippy --all-targets -- -D warnings
npm run cargo -- fmt --check
```

For native build instructions, signing inputs, expected artifact paths, and release verification, see [RELEASE.md](./RELEASE.md) and [tests/device-matrix.md](./tests/device-matrix.md).

The npm Cargo and Tauri commands fall back to the user cache (`~/.cargo`) if the configured Cargo home or registry is read-only. For direct Cargo commands in that environment, run `export CARGO_HOME="$HOME/.cargo"` in your shell first.
