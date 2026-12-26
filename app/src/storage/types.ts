/** Persistence boundary. UI and planner logic depend only on this contract. */
export interface StoredRecord<T = Record<string, unknown>> {
  id: string
  updatedAt: string
  data: T
  revision?: number
}
export interface PortableBundle<T = Record<string, unknown>> {
  schemaVersion: number
  appId: string
  exportedAt: string
  records: StoredRecord<T>[]
}
export type ChangeOrigin = 'local' | 'remote' | 'import'
export type ChangeListener<T> = (records: StoredRecord<T>[], origin: ChangeOrigin) => void
export interface StorageAdapter<T = Record<string, unknown>> {
  readonly tier: 1 | 2 | 3 | 4
  list(): Promise<StoredRecord<T>[]>
  get(id: string): Promise<StoredRecord<T> | null>
  upsert(id: string, data: T): Promise<StoredRecord<T>>
  remove(id: string): Promise<boolean>
  subscribe(listener: ChangeListener<T>): () => void
  exportBundle(): Promise<PortableBundle<T>>
  importBundle(bundle: PortableBundle<T>, mode?: 'merge' | 'replace'): Promise<number>
}
export class StorageError extends Error {
  readonly retryable: boolean
  readonly causeValue: unknown
  constructor(message: string, retryable = true, causeValue?: unknown) {
    super(message); this.name = 'StorageError'; this.retryable = retryable; this.causeValue = causeValue
  }
}
