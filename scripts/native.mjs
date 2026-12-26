import { spawnSync } from 'node:child_process'
import { accessSync, constants, existsSync } from 'node:fs'
import { join } from 'node:path'

// Some build images install Cargo and its read-only registry together.
const home = process.env.CARGO_HOME
if (home) {
  const registry = join(home, 'registry')
  try {
    accessSync(existsSync(registry) ? registry : home, constants.W_OK)
  } catch (error) {
    // Cargo creates missing homes itself. Only redirect permission failures.
    if (['EACCES', 'EPERM', 'EROFS'].includes(error.code)) {
      delete process.env.CARGO_HOME // Use Cargo's per-user default.
    } else if (error.code !== 'ENOENT') {
      throw error
    }
  }
}

if (process.argv[2] === 'cargo') {
  const result = spawnSync('cargo', process.argv.slice(3), {
    cwd: new URL('../src-tauri/', import.meta.url),
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} else {
  await import('@tauri-apps/cli/tauri.js')
}
