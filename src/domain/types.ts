/** Stable, versioned domain records for saved days and reusable templates. */
export const DAY_SCHEMA_VERSION = 1 as const

export type StableId = string
export type LocalDate = string // YYYY-MM-DD in the selected time zone.
export type LocalTime = string // HH:mm, 24-hour wall time.
export type Importance = 'must' | 'should' | 'could'
export type TaskKind = 'deep-focus' | 'light' | 'errand' | 'call'
export type PlacementKind = 'task' | 'appointment' | 'break' | 'buffer'
export type CompletionState = 'planned' | 'in-progress' | 'done' | 'missed'

export interface LocalWindow {
  date: LocalDate
  start: LocalTime
  end: LocalTime
  timeZone: string
}

export interface DayPreferences {
  dayWindow: LocalWindow
  highEnergyWindow: Pick<LocalWindow, 'start' | 'end'>
  mealBreakMinutes: number
  recoveryBreakMinutes: number
  maxDeepWorkBlocks: number
  bufferMinutes: number
  protectFirstHour: boolean
}

export interface Task {
  id: StableId
  title: string
  estimateMinutes: number
  importance: Importance
  kind: TaskKind
  dueAt?: LocalTime
  doToday: boolean
}

export interface Appointment {
  id: StableId
  title: string
  window: LocalWindow
  reason: string
}

export interface Placement {
  id: StableId
  taskId?: StableId
  appointmentId?: StableId
  title: string
  kind: PlacementKind
  window: LocalWindow
  status: CompletionState
  locked: boolean
  reason: string
  originalMinutes?: number
  plannedMinutes?: number
  completedMinutes?: number
}

export interface OverflowItem {
  taskId: StableId
  originalMinutes: number
  plannedMinutes: number
  reason: string
}

export interface DaySnapshot {
  schemaVersion: typeof DAY_SCHEMA_VERSION
  id: StableId
  date: LocalDate
  timeZone: string
  revision: number
  preferences: DayPreferences
  tasks: Task[]
  appointments: Appointment[]
  placements: Placement[]
  overflow: OverflowItem[]
  createdAt: string
  updatedAt: string
}

export interface DayTemplate {
  schemaVersion: typeof DAY_SCHEMA_VERSION
  id: StableId
  name: string
  description: string
  preferences: Omit<DayPreferences, 'dayWindow'> & { dayWindow: Omit<LocalWindow, 'date'> }
  tasks: Task[]
  appointments: Array<Omit<Appointment, 'window'> & { window: Omit<LocalWindow, 'date'> }>
  revision: number
  updatedAt: string
}

