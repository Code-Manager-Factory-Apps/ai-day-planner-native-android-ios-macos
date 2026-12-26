import { beforeEach, describe, expect, it } from 'vitest'
import { LocalStorageAdapter } from './local'
import { SharedStorageAdapter, type DayReplicationTransport } from './shared'
import type { ChangeListener, PortableBundle, StorageAdapter, StoredRecord } from './types'
import { PlannerStore } from '../state/plannerStore'
import type { DayRecordV1 } from '../contracts'

class MemoryAdapter<T> implements StorageAdapter<T> {
  readonly tier = 1 as const
  records = new Map<string, StoredRecord<T>>()
  listeners = new Set<ChangeListener<T>>()
  fail = false
  async list() { if (this.fail) throw new Error('offline'); return [...this.records.values()] }
  async get(id: string) { if (this.fail) throw new Error('offline'); return this.records.get(id) ?? null }
  async upsert(id: string, data: T) { if (this.fail) throw new Error('offline'); const row = { id, data, updatedAt: new Date().toISOString(), revision: (this.records.get(id)?.revision ?? 0) + 1 }; this.records.set(id, row); for (const listener of this.listeners) listener(await this.list(), 'local'); return row }
  async remove(id: string) { if (this.fail) throw new Error('offline'); const removed = this.records.delete(id); if (removed) for (const listener of this.listeners) listener(await this.list(), 'local'); return removed }
  subscribe(listener: ChangeListener<T>) { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  async exportBundle(): Promise<PortableBundle<T>> { return { schemaVersion: 1, appId: 'dayloom', exportedAt: new Date().toISOString(), records: await this.list() } }
  async importBundle(bundle: PortableBundle<T>, mode: 'merge' | 'replace' = 'merge') { if (mode === 'replace') this.records.clear(); for (const row of bundle.records) this.records.set(row.id, row); for (const listener of this.listeners) listener(await this.list(), 'import'); return bundle.records.length }
}
class FakeTransport<T> implements DayReplicationTransport<T> {
  listeners = new Set<(record: StoredRecord<T>) => void>()
  sent: StoredRecord<T>[] = []
  async publish(record: StoredRecord<T>) { this.sent.push(record) }
  subscribe(listener: (record: StoredRecord<T>) => void) { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  receive(record: StoredRecord<T>) { for (const listener of this.listeners) listener(record) }
}

beforeEach(() => {
  const data = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) }, removeItem: (key: string) => data.delete(key) } })
})

describe('storage adapter contract', () => {
  it('lists, gets, upserts, removes, and unsubscribes local records', async () => {
    const adapter = new LocalStorageAdapter<{ value: number }>()
    let notifications = 0
    const stop = adapter.subscribe(() => notifications++)
    const saved = await adapter.upsert('one', { value: 1 })
    expect(await adapter.get('one')).toEqual(saved)
    expect(await adapter.list()).toHaveLength(1)
    expect(await adapter.remove('one')).toBe(true)
    expect(await adapter.get('one')).toBeNull()
    stop()
    await adapter.upsert('two', { value: 2 })
    expect(notifications).toBe(2)
  })

  it('exports and imports portable bundles in merge and replace modes', async () => {
    const first = new LocalStorageAdapter<{ value: number }>()
    const second = new LocalStorageAdapter<{ value: number }>()
    await first.upsert('one', { value: 1 })
    const bundle = await first.exportBundle()
    expect(await second.importBundle(bundle)).toBe(1)
    expect(await second.get('one')).toMatchObject({ data: { value: 1 } })
    await second.upsert('extra', { value: 2 })
    await second.importBundle(bundle, 'replace')
    expect((await second.list()).map((record) => record.id)).toEqual(['one'])
  })

  it('exposes storage failures and clears them after a successful retry', async () => {
    const local = new MemoryAdapter<DayRecordV1>()
    const store = new PlannerStore(local)
    local.fail = true
    await store.load()
    expect(store.getSnapshot().error).toMatchObject({ code: 'STORAGE_UNAVAILABLE', retryable: true })
    local.fail = false
    await store.retry()
    expect(store.getSnapshot().error).toBeNull()
    store.dispose()
  })

  it('keeps records when switching tiers and applies each remote revision once without echo', async () => {
    const local = new MemoryAdapter<{ value: number }>()
    const baseTier = new SharedStorageAdapter(local)
    await baseTier.upsert('day', { value: 1 })
    baseTier.close()
    const transport = new FakeTransport<{ value: number }>()
    const shared = new SharedStorageAdapter(local, transport)
    shared.selectForSharing(['day'])
    let changes = 0
    shared.subscribe((_records, origin) => { if (origin === 'remote') changes++ })
    const outgoing = await shared.upsert('day', { value: 2 })
    expect(transport.sent).toHaveLength(1)
    transport.receive({ ...outgoing, revision: 3, data: { value: 3 } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect((await local.get('day'))?.data.value).toBe(3)
    expect(changes).toBe(1)
    expect(transport.sent).toHaveLength(1)
  })
})
