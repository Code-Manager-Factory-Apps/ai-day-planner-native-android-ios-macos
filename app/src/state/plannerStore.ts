import type { DayRecordV1, PlannerErrorV1 } from '../contracts'
import { createStorageAdapter } from '../storage'
import type { StorageAdapter, StoredRecord } from '../storage'
export interface PlannerState { days: DayRecordV1[]; loading: boolean; error: PlannerErrorV1 | null }
type StoreListener = () => void
const initial: PlannerState = { days: [], loading: false, error: null }
function toError(error: unknown): PlannerErrorV1 {
  const message = error instanceof Error ? error.message : 'Planner storage failed.'
  return { contractVersion: 1, code: 'STORAGE_UNAVAILABLE', message, retryable: true }
}
/** Central planner state. Components subscribe here and never call storage directly. */
export class PlannerStore {
  private state = initial
  private listeners = new Set<StoreListener>()
  private stopStorage: () => void
  constructor(readonly storage: StorageAdapter<DayRecordV1> = createStorageAdapter<DayRecordV1>()) {
    this.stopStorage = storage.subscribe((records) => {
      this.state = { ...this.state, days: records.map((entry) => entry.data), error: null }
      this.emit()
    })
  }
  getSnapshot = () => this.state
  subscribe = (listener: StoreListener) => { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  private emit() { for (const listener of this.listeners) listener() }
  async load() {
    this.state = { ...this.state, loading: true, error: null }; this.emit()
    try { this.state = { days: (await this.storage.list()).map((entry) => entry.data), loading: false, error: null } }
    catch (error) { this.state = { ...this.state, loading: false, error: toError(error) } }
    this.emit()
  }
  async save(record: DayRecordV1) {
    this.state = { ...this.state, error: null }; this.emit()
    try { await this.storage.upsert(record.id, record); return true }
    catch (error) { this.state = { ...this.state, error: toError(error) }; this.emit(); return false }
  }
  async remove(id: string) {
    try { const removed = await this.storage.remove(id); if (!removed) return false; return true }
    catch (error) { this.state = { ...this.state, error: toError(error) }; this.emit(); return false }
  }
  async retry() { await this.load() }
  clearError() { this.state = { ...this.state, error: null }; this.emit() }
  async exportBundle() { try { return await this.storage.exportBundle() } catch (error) { this.state = { ...this.state, error: toError(error) }; this.emit(); throw error } }
  async importBundle(bundle: Parameters<StorageAdapter<DayRecordV1>['importBundle']>[0], mode?: 'merge' | 'replace') {
    try { return await this.storage.importBundle(bundle, mode) }
    catch (error) { this.state = { ...this.state, error: toError(error) }; this.emit(); throw error }
  }
  dispose() { this.stopStorage(); this.listeners.clear() }
}
export const plannerStore = new PlannerStore()
export type PlannerStoredRecord = StoredRecord<DayRecordV1>
