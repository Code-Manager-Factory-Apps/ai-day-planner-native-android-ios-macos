/** Shared frontend/native wire contracts. Bump the suffix when serialized shapes change. */
export const CONTRACT_VERSION = 1 as const

export type LocalDate = string // YYYY-MM-DD in the device's local calendar.
export type LocalTime = string // HH:mm, 24-hour local wall time.
export type Revision = number
export type Importance = 'must' | 'should' | 'could'
export type WorkKind = 'deep-focus' | 'light' | 'errand' | 'call'
export type BlockKind = 'task' | 'appointment' | 'break' | 'buffer'
export type BlockStatus = 'planned' | 'in-progress' | 'done' | 'missed'

export interface DayPreferencesV1 {
  dayStart: LocalTime
  dayEnd: LocalTime
  highEnergyStart: LocalTime
  highEnergyEnd: LocalTime
  mealBreakMinutes: number
  breakMinutes: number
  maxDeepWorkBlocks: number
  bufferMinutes: number
  protectFirstHour: boolean
}

export interface DayItemV1 {
  id: string
  title: string
  estimateMinutes: number
  importance: Importance
  kind: WorkKind
  dueAt?: LocalTime
  doToday: boolean
  fixedStart?: LocalTime
  fixedEnd?: LocalTime
}

export interface ScheduledBlockV1 {
  id: string
  itemId?: string
  title: string
  kind: BlockKind
  start: LocalTime
  end: LocalTime
  status: BlockStatus
  locked: boolean
  reason: string
  originalDurationMinutes?: number
  revisedDurationMinutes?: number
}

export interface UnscheduledItemV1 {
  itemId: string
  estimateMinutes: number
  reason: string
}

export interface DayPlanV1 {
  date: LocalDate
  timeZone: string
  preferences: DayPreferencesV1
  items: DayItemV1[]
  blocks: ScheduledBlockV1[]
  unscheduled: UnscheduledItemV1[]
  updatedAt: string // RFC 3339 instant.
}

/** Durable snapshot with optimistic concurrency for SQLite and peer replication. */
export interface DayRecordV1 {
  contractVersion: typeof CONTRACT_VERSION
  id: LocalDate
  revision: Revision
  plan: DayPlanV1
}

export interface TemplateRecordV1 {
  contractVersion: typeof CONTRACT_VERSION
  id: string
  name: string
  preferences: DayPreferencesV1
  items: DayItemV1[]
  updatedAt: string
}

export type PlannerErrorCode =
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'REVISION_CONFLICT'
  | 'STORAGE_UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'PLATFORM_UNAVAILABLE'
  | 'INTERNAL'

export interface PlannerErrorV1 {
  contractVersion: typeof CONTRACT_VERSION
  code: PlannerErrorCode
  message: string
  retryable: boolean
  details?: Record<string, string | number | boolean | null>
}

/** Native command names and payload/results. Use invokeCommand() rather than raw invoke(). */
export interface CommandMapV1 {
  day_get: { args: { date: LocalDate }; result: DayRecordV1 | null }
  day_save: {
    args: { record: DayRecordV1; expectedRevision: Revision | null }
    result: DayRecordV1
  }
  day_list: { args: { limit?: number }; result: DayRecordV1[] }
  day_delete: { args: { date: LocalDate; expectedRevision: Revision }; result: null }
  template_list: { args: Record<string, never>; result: TemplateRecordV1[] }
}

export type PlannerCommandV1 = keyof CommandMapV1

/** Revision notifications are emitted only after a committed local or peer update. */
export interface PlannerEventMapV1 {
  'planner://day-revision': {
    contractVersion: typeof CONTRACT_VERSION
    date: LocalDate
    revision: Revision
    origin: 'local' | 'peer'
  }
  'planner://share-state': {
    contractVersion: typeof CONTRACT_VERSION
    state: 'idle' | 'pairing' | 'connected' | 'disconnected'
    peerCount: number
  }
}

export type PlannerEventNameV1 = keyof PlannerEventMapV1

/** UI-independent actions used by details panels, timeline and keyboard controls. */
export interface PlannerComponentActionsV1 {
  onMoveBlock: (blockId: string, start: LocalTime) => void
  onResizeBlock: (blockId: string, durationMinutes: number) => void
  onToggleLock: (blockId: string) => void
  onSetDone: (blockId: string, done: boolean) => void
  onBumpImportance: (itemId: string) => void
  onReplanRemaining: (now: LocalTime) => void
}

/** Small canonical record shared by UI, command and adapter tests. */
export const sampleDayRecordV1: DayRecordV1 = {
  contractVersion: CONTRACT_VERSION,
  id: '2026-12-26',
  revision: 1,
  plan: {
    date: '2026-12-26',
    timeZone: 'Asia/Dhaka',
    preferences: {
      dayStart: '08:00',
      dayEnd: '18:00',
      highEnergyStart: '09:00',
      highEnergyEnd: '12:00',
      mealBreakMinutes: 45,
      breakMinutes: 10,
      maxDeepWorkBlocks: 2,
      bufferMinutes: 10,
      protectFirstHour: false,
    },
    items: [
      { id: 'draft', title: 'Finish the project outline', estimateMinutes: 60, importance: 'must', kind: 'deep-focus', doToday: true },
      { id: 'market', title: 'Pick up groceries', estimateMinutes: 35, importance: 'should', kind: 'errand', doToday: true },
    ],
    blocks: [
      { id: 'block-draft', itemId: 'draft', title: 'Finish the project outline', kind: 'task', start: '09:00', end: '10:00', status: 'planned', locked: false, reason: 'Important focused work placed in the high-energy window.' },
      { id: 'break-1', title: 'Short reset', kind: 'break', start: '10:00', end: '10:10', status: 'planned', locked: false, reason: 'A short recovery break follows focused work.' },
    ],
    unscheduled: [{ itemId: 'market', estimateMinutes: 35, reason: 'Not placed in this small fixture.' }],
    updatedAt: '2026-12-26T08:00:00+06:00',
  },
}
