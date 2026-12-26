import type { ChangeListener, PortableBundle, StorageAdapter, StoredRecord } from './types'

/** Optional Tier 2 replication over the same local adapter. Remote transport stays unconfigured. */
export interface DayReplicationTransport<T> {
  publish(record: StoredRecord<T>): Promise<void>
  subscribe(listener: (record: StoredRecord<T>) => void): () => void
}
export class SharedStorageAdapter<T> implements StorageAdapter<T> {
  readonly tier = 2 as const
  private selected = new Set<string>()
  private listeners = new Set<ChangeListener<T>>()
  private suppressBase = false
  private stopBase: () => void
  private stopRemote: () => void
  constructor(private readonly local: StorageAdapter<T>, private readonly transport?: DayReplicationTransport<T>) {
    this.stopBase = local.subscribe((records, origin) => { if (!this.suppressBase) this.emit(records, origin) })
    this.stopRemote = transport?.subscribe((record) => { void this.acceptRemote(record) }) ?? (() => undefined)
  }
  selectForSharing(ids: Iterable<string>) { this.selected = new Set(ids) }
  async acceptRemote(record: StoredRecord<T>): Promise<void> {
    const current = await this.local.get(record.id)
    if (current && (current.revision ?? 0) >= (record.revision ?? 0)) return
    this.suppressBase = true
    try { await this.local.upsert(record.id, record.data) }
    finally { this.suppressBase = false }
    this.emit(await this.local.list(), 'remote')
  }
  private emit(records: StoredRecord<T>[], origin: 'local' | 'remote' | 'import') { for (const listener of this.listeners) listener(records, origin) }
  get tierLocal(): StorageAdapter<T> { return this.local }
  async list() { return this.local.list() }
  async get(id: string) { return this.local.get(id) }
  async upsert(id: string, data: T) {
    const record = await this.local.upsert(id, data)
    if (this.selected.has(id) && this.transport) await this.transport.publish(record)
    return record
  }
  remove(id: string) { return this.local.remove(id) }
  subscribe(listener: ChangeListener<T>) { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  exportBundle(): Promise<PortableBundle<T>> { return this.local.exportBundle() }
  importBundle(bundle: PortableBundle<T>, mode?: 'merge' | 'replace') { return this.local.importBundle(bundle, mode) }
  close() { this.stopBase(); this.stopRemote(); this.listeners.clear() }
}
