import type {
  BlockKind,
  DayPlanV1,
  LocalDate,
  LocalTime,
  ScheduledBlockV1,
} from '../contracts'
import { isValidLocalDate, isValidLocalTime, localDateTimeToInstant } from '../domain/time'

export const REMINDER_PREFS_STORAGE_KEY = 'dayloom:device-reminders:v1'

export type ReminderPermissionState = 'default' | 'granted' | 'denied' | 'unsupported'

export interface ReminderPreferences {
  enabled: boolean
  leadMinutes: number
  includeTasks: boolean
  includeAppointments: boolean
  includeBreaks: boolean
  updatedAt: string
}

export interface ScheduledReminder {
  id: string
  date: LocalDate
  blockId: string
  title: string
  body: string
  kind: BlockKind
  fireAt: string
  fireAtMs: number
}

export interface ReminderReconcileResult {
  permission: ReminderPermissionState
  enabled: boolean
  scheduled: ScheduledReminder[]
  cancelledIds: string[]
  skippedPastCount: number
}

export interface ReminderTransport {
  getPermission(): Promise<ReminderPermissionState>
  requestPermission(): Promise<ReminderPermissionState>
  listScheduled(): Promise<ScheduledReminder[]>
  schedule(reminder: ScheduledReminder): Promise<void>
  cancel(ids: string[]): Promise<void>
}

export interface ReminderClock {
  now(): Date
}

const DEFAULT_PREFERENCES: ReminderPreferences = {
  enabled: false,
  leadMinutes: 0,
  includeTasks: true,
  includeAppointments: true,
  includeBreaks: false,
  updatedAt: '1970-01-01T00:00:00.000Z',
}

function clampLeadMinutes(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(120, Math.round(value)))
}

export function buildReminderId(date: LocalDate, blockId: string): string {
  return `reminder:${date}:${blockId}`
}

function shouldNotifyBlockKind(kind: BlockKind, prefs: ReminderPreferences): boolean {
  if (kind === 'buffer') return false
  if (kind === 'task') return prefs.includeTasks
  if (kind === 'appointment') return prefs.includeAppointments
  if (kind === 'break') return prefs.includeBreaks
  return false
}

function computeBlockFireInstant(
  date: LocalDate,
  start: LocalTime,
  timeZone: string,
  leadMinutes: number,
): Date | null {
  if (!isValidLocalDate(date) || !isValidLocalTime(start)) return null
  try {
    const startInstant = localDateTimeToInstant(date, start, timeZone)
    return new Date(startInstant.getTime() - clampLeadMinutes(leadMinutes) * 60_000)
  } catch {
    return null
  }
}

function formatReminderBody(block: ScheduledBlockV1, leadMinutes: number): string {
  const leadText = leadMinutes > 0 ? `Starts in ${leadMinutes} min (${block.start})` : `Starts at ${block.start}`
  return block.reason ? `${leadText} — ${block.reason}` : leadText
}

export interface DesiredRemindersOutput {
  desired: ScheduledReminder[]
  skippedPastCount: number
}

/**
 * Computes the exact set of future local alerts for a day plan at `now`.
 * Completed, missed, buffer, and past blocks are excluded so replans remove obsolete alerts.
 */
export function computeDesiredReminders(
  plan: DayPlanV1,
  now: Date,
  preferences: ReminderPreferences,
): DesiredRemindersOutput {
  if (!preferences.enabled) {
    return { desired: [], skippedPastCount: 0 }
  }

  const nowMs = now.getTime()
  const leadMinutes = clampLeadMinutes(preferences.leadMinutes)
  const desired: ScheduledReminder[] = []
  let skippedPastCount = 0

  for (const block of plan.blocks) {
    if (block.status === 'done' || block.status === 'missed') continue
    if (!shouldNotifyBlockKind(block.kind, preferences)) continue

    const fireInstant = computeBlockFireInstant(plan.date, block.start, plan.timeZone, leadMinutes)
    if (!fireInstant) continue

    const fireAtMs = fireInstant.getTime()
    if (fireAtMs <= nowMs) {
      skippedPastCount += 1
      continue
    }

    desired.push({
      id: buildReminderId(plan.date, block.id),
      date: plan.date,
      blockId: block.id,
      title: block.title,
      body: formatReminderBody(block, leadMinutes),
      kind: block.kind,
      fireAt: fireInstant.toISOString(),
      fireAtMs,
    })
  }

  desired.sort((a, b) => a.fireAtMs - b.fireAtMs || a.id.localeCompare(b.id))
  return { desired, skippedPastCount }
}

/**
 * Default browser/Web-Notification transport.
 * Safe when Notification API is absent or permission is refused.
 */
export class WebReminderTransport implements ReminderTransport {
  private readonly scheduled = new Map<string, ScheduledReminder>()

  async getPermission(): Promise<ReminderPermissionState> {
    if (typeof globalThis === 'undefined' || !('Notification' in globalThis)) {
      return 'unsupported'
    }
    const perm = globalThis.Notification.permission
    if (perm === 'granted' || perm === 'denied' || perm === 'default') return perm
    return 'unsupported'
  }

  async requestPermission(): Promise<ReminderPermissionState> {
    if (typeof globalThis === 'undefined' || !('Notification' in globalThis)) {
      return 'unsupported'
    }
    try {
      const result = await globalThis.Notification.requestPermission()
      if (result === 'granted' || result === 'denied' || result === 'default') return result
      return 'denied'
    } catch {
      return 'denied'
    }
  }

  async listScheduled(): Promise<ScheduledReminder[]> {
    return [...this.scheduled.values()].sort((a, b) => a.fireAtMs - b.fireAtMs)
  }

  async schedule(reminder: ScheduledReminder): Promise<void> {
    this.scheduled.set(reminder.id, reminder)
  }

  async cancel(ids: string[]): Promise<void> {
    for (const id of ids) {
      this.scheduled.delete(id)
    }
  }
}

export function loadDeviceReminderPreferences(
  storage: Pick<Storage, 'getItem'> | undefined = typeof globalThis !== 'undefined' ? globalThis.localStorage : undefined,
): ReminderPreferences {
  if (!storage) return { ...DEFAULT_PREFERENCES }
  try {
    const raw = storage.getItem(REMINDER_PREFS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_PREFERENCES }
    const parsed = JSON.parse(raw) as Partial<ReminderPreferences>
    return {
      enabled: Boolean(parsed.enabled),
      leadMinutes: clampLeadMinutes(typeof parsed.leadMinutes === 'number' ? parsed.leadMinutes : 0),
      includeTasks: parsed.includeTasks ?? true,
      includeAppointments: parsed.includeAppointments ?? true,
      includeBreaks: parsed.includeBreaks ?? false,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : DEFAULT_PREFERENCES.updatedAt,
    }
  } catch {
    return { ...DEFAULT_PREFERENCES }
  }
}

export function saveDeviceReminderPreferences(
  prefs: ReminderPreferences,
  storage: Pick<Storage, 'setItem'> | undefined = typeof globalThis !== 'undefined' ? globalThis.localStorage : undefined,
): void {
  if (!storage) return
  try {
    storage.setItem(REMINDER_PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Device preference storage failure must never block planning.
  }
}

export class ReminderService {
  private preferences: ReminderPreferences
  private readonly transport: ReminderTransport
  private readonly clock: ReminderClock
  private readonly storage: Storage | undefined

  constructor(options: {
    transport?: ReminderTransport
    clock?: ReminderClock
    storage?: Storage
  } = {}) {
    this.transport = options.transport ?? new WebReminderTransport()
    this.clock = options.clock ?? { now: () => new Date() }
    this.storage = options.storage ?? (typeof globalThis !== 'undefined' ? globalThis.localStorage : undefined)
    this.preferences = loadDeviceReminderPreferences(this.storage)
  }

  getPreferences(): ReminderPreferences {
    return { ...this.preferences }
  }

  async getPermissionState(): Promise<ReminderPermissionState> {
    return this.transport.getPermission()
  }

  /**
   * Opts in or out on this device only.
   * Refusing permission disables reminders cleanly and never throws or blocks planning.
   */
  async setOptIn(enabled: boolean): Promise<{ preferences: ReminderPreferences; permission: ReminderPermissionState }> {
    const nowIso = this.clock.now().toISOString()
    if (!enabled) {
      this.preferences = { ...this.preferences, enabled: false, updatedAt: nowIso }
      saveDeviceReminderPreferences(this.preferences, this.storage)
      await this.cancelAll()
      const permission = await this.transport.getPermission()
      return { preferences: this.getPreferences(), permission }
    }

    let permission = await this.transport.getPermission()
    if (permission === 'default') {
      permission = await this.transport.requestPermission()
    }

    if (permission !== 'granted') {
      this.preferences = { ...this.preferences, enabled: false, updatedAt: nowIso }
      saveDeviceReminderPreferences(this.preferences, this.storage)
      await this.cancelAll()
      return { preferences: this.getPreferences(), permission }
    }

    this.preferences = { ...this.preferences, enabled: true, updatedAt: nowIso }
    saveDeviceReminderPreferences(this.preferences, this.storage)
    return { preferences: this.getPreferences(), permission }
  }

  updatePreferences(
    patch: Partial<Pick<ReminderPreferences, 'leadMinutes' | 'includeTasks' | 'includeAppointments' | 'includeBreaks'>>,
  ): ReminderPreferences {
    this.preferences = {
      ...this.preferences,
      ...patch,
      leadMinutes: clampLeadMinutes(patch.leadMinutes ?? this.preferences.leadMinutes),
      updatedAt: this.clock.now().toISOString(),
    }
    saveDeviceReminderPreferences(this.preferences, this.storage)
    return this.getPreferences()
  }

  async getScheduled(): Promise<ScheduledReminder[]> {
    return this.transport.listScheduled()
  }

  async cancelAll(): Promise<string[]> {
    const existing = await this.transport.listScheduled()
    const ids = existing.map((entry) => entry.id)
    if (ids.length > 0) {
      await this.transport.cancel(ids)
    }
    return ids
  }

  /**
   * Reconciles scheduled future alerts for the given plan against `now` (or the service clock).
   * Removes obsolete alerts from edits, replans, completions, time changes, or opt-out.
   */
  async reconcile(plan: DayPlanV1, now: Date = this.clock.now()): Promise<ReminderReconcileResult> {
    const permission = await this.transport.getPermission()
    const existing = await this.transport.listScheduled()

    if (!this.preferences.enabled || permission !== 'granted') {
      const cancelledIds = existing.map((entry) => entry.id)
      if (cancelledIds.length > 0) {
        await this.transport.cancel(cancelledIds)
      }
      return {
        permission,
        enabled: this.preferences.enabled,
        scheduled: [],
        cancelledIds,
        skippedPastCount: 0,
      }
    }

    const { desired, skippedPastCount } = computeDesiredReminders(plan, now, this.preferences)
    const desiredById = new Map(desired.map((entry) => [entry.id, entry]))
    const existingById = new Map(existing.map((entry) => [entry.id, entry]))

    const cancelledIds: string[] = []
    for (const prev of existing) {
      if (!desiredById.has(prev.id)) {
        cancelledIds.push(prev.id)
      }
    }

    if (cancelledIds.length > 0) {
      await this.transport.cancel(cancelledIds)
    }

    for (const next of desired) {
      const prev = existingById.get(next.id)
      const changed =
        !prev ||
        prev.fireAtMs !== next.fireAtMs ||
        prev.title !== next.title ||
        prev.body !== next.body
      if (changed) {
        await this.transport.schedule(next)
      }
    }

    const scheduled = await this.transport.listScheduled()
    return {
      permission,
      enabled: this.preferences.enabled,
      scheduled,
      cancelledIds,
      skippedPastCount,
    }
  }
}

/**
 * Subscribes to foreground resume, focus, and system time/timezone transitions
 * so reminder reconciliation runs automatically when the app resumes.
 */
export function subscribeReminderResume(onResume: () => void): () => void {
  if (typeof window === 'undefined' && typeof document === 'undefined') {
    return () => {}
  }
  const handleVisibility = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      onResume()
    }
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onResume)
    window.addEventListener('pageshow', onResume)
  }
  return () => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility)
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', onResume)
      window.removeEventListener('pageshow', onResume)
    }
  }
}
