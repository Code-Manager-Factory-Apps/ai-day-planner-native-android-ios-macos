import type { StorageAdapter } from './types'
import { LocalStorageAdapter } from './local'
import { SharedStorageAdapter, type DayReplicationTransport } from './shared'
export * from './types'
export { LocalStorageAdapter } from './local'
export { SharedStorageAdapter } from './shared'

/** Tier 1 is default. Tier 2 requires an explicitly supplied peer transport. */
export function createStorageAdapter<T>(options: { tier?: 1 } | { tier: 2; transport?: DayReplicationTransport<T> } = { tier: 1 }): StorageAdapter<T> {
  const local = new LocalStorageAdapter<T>()
  if (options.tier === 2) return new SharedStorageAdapter(local, options.transport)
  return local
}
