import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type { DayRecordV1 } from '../contracts'
import { StorageError, type ChangeListener, type PortableBundle, type StorageAdapter, type StoredRecord } from './types'
const APP_ID = 'dayloom'
const SCHEMA_VERSION = 1
const LOCAL_KEY = 'dayloom:storage:v1'

/** Local Tier 1. SQLite is the native source of truth; localStorage supports browser preview. */
export class LocalStorageAdapter<T = Record<string, unknown>> implements StorageAdapter<T> {
  readonly tier = 1 as const
  private listeners = new Set<ChangeListener<T>>()
  private nativeEvent?: Promise<UnlistenFn>
  private readonly native = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
  private writing = false
  private readonly lastLocalRevision = new Map<string, number>()
  private async nativeCall<R>(command: string, args?: Record<string, unknown>): Promise<R> {
    try { return await invoke<R>(command, args) }
    catch (error) { throw new StorageError(`Local storage ${command} failed. Retry when storage is available.`, true, error) }
  }
  private readBrowser(): StoredRecord<T>[] {
    try { const raw = globalThis.localStorage?.getItem(LOCAL_KEY); return raw ? JSON.parse(raw) as StoredRecord<T>[] : [] }
    catch (error) { throw new StorageError('Could not read local planner data.', true, error) }
  }
  private publish(records: StoredRecord<T>[], origin: 'local' | 'remote' | 'import') { for (const listener of this.listeners) listener(records, origin) }
  async list(): Promise<StoredRecord<T>[]> {
    if (!this.native) return this.readBrowser().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const days = await this.nativeCall<DayRecordV1[]>('day_list')
    return days.map((day) => ({ id: day.id, updatedAt: day.plan.updatedAt, revision: day.revision, data: day as T }))
  }
  async get(id: string): Promise<StoredRecord<T> | null> {
    if (!this.native) return this.readBrowser().find((record) => record.id === id) ?? null
    const day = await this.nativeCall<DayRecordV1 | null>('day_get', { date: id })
    return day ? { id: day.id, updatedAt: day.plan.updatedAt, revision: day.revision, data: day as T } : null
  }
  async upsert(id: string, data: T): Promise<StoredRecord<T>> {
    let record: StoredRecord<T>
    if (this.native) {
      const next = data as DayRecordV1
      this.writing = true
      try {
        const saved = await this.nativeCall<DayRecordV1>('day_save', { record: next, expectedRevision: next.revision > 0 ? next.revision : null })
        record = { id: saved.id, updatedAt: saved.plan.updatedAt, revision: saved.revision, data: saved as T }
        this.lastLocalRevision.set(saved.id, saved.revision)
      } finally { this.writing = false }
    } else {
      const records = this.readBrowser().filter((item) => item.id !== id)
      record = { id, updatedAt: new Date().toISOString(), data }
      records.push(record)
      try { globalThis.localStorage?.setItem(LOCAL_KEY, JSON.stringify(records)) }
      catch (error) { throw new StorageError('Could not save planner data on this device.', true, error) }
    }
    this.publish(await this.list(), 'local')
    return record
  }
  async remove(id: string): Promise<boolean> {
    const existing = await this.get(id)
    if (!existing) return false
    if (this.native) await this.nativeCall<null>('day_delete', { date: id, expectedRevision: existing.revision ?? 0 })
    else {
      try { globalThis.localStorage?.setItem(LOCAL_KEY, JSON.stringify(this.readBrowser().filter((item) => item.id !== id))) }
      catch (error) { throw new StorageError('Could not remove planner data from this device.', true, error) }
    }
    this.publish(await this.list(), 'local')
    return true
  }
  subscribe(listener: ChangeListener<T>): () => void {
    this.listeners.add(listener)
    if (this.native && !this.nativeEvent) this.nativeEvent = listen<{ date: string; revision: number; origin: 'local' | 'peer' }>('planner://day-revision', async (event) => {
      if (this.writing || ((this.lastLocalRevision.get(event.payload.date) ?? 0) >= event.payload.revision)) return
      try { this.publish(await this.list(), event.payload.origin === 'peer' ? 'remote' : 'local') } catch { /* explicit retry reports errors */ }
    })
    return () => this.listeners.delete(listener)
  }
  async exportBundle(): Promise<PortableBundle<T>> {
    if (this.native) {
      const nativeBundle = await this.nativeCall<{ schemaVersion: number; appId: string; exportedAt: string; days: DayRecordV1[] }>('export_bundle')
      return { schemaVersion: nativeBundle.schemaVersion, appId: nativeBundle.appId, exportedAt: nativeBundle.exportedAt, records: nativeBundle.days.map((day) => ({ id: day.id, updatedAt: day.plan.updatedAt, revision: day.revision, data: day as T })) }
    }
    return { schemaVersion: SCHEMA_VERSION, appId: APP_ID, exportedAt: new Date().toISOString(), records: await this.list() }
  }
  async importBundle(bundle: PortableBundle<T>, mode: 'merge' | 'replace' = 'merge'): Promise<number> {
    if (bundle?.schemaVersion !== SCHEMA_VERSION || bundle.appId !== APP_ID || !Array.isArray(bundle.records)) throw new StorageError('Portable bundle is invalid or belongs to another app.', false)
    if (this.native) {
      const days = bundle.records.map((record) => record.data as DayRecordV1)
      await this.nativeCall('import_bundle', { bundle: { schemaVersion: bundle.schemaVersion, appId: bundle.appId, exportedAt: bundle.exportedAt, days, templates: [] }, mode })
      this.publish(await this.list(), 'import')
      return bundle.records.length
    }
    const current = mode === 'replace' ? [] : this.readBrowser()
    const map = new Map(current.map((record) => [record.id, record]))
    for (const record of bundle.records) {
      if (!record || !record.id || typeof record.updatedAt !== 'string') throw new StorageError('Portable bundle contains an invalid record.', false)
      const previous = map.get(record.id)
      if (!previous || record.updatedAt >= previous.updatedAt) map.set(record.id, record)
    }
    const records = [...map.values()]
    try { globalThis.localStorage?.setItem(LOCAL_KEY, JSON.stringify(records)) }
    catch (error) { throw new StorageError('Could not import planner data on this device.', true, error) }
    this.publish(records, 'import')
    return bundle.records.length
  }
}
