import type { DayItemV1, DayPlanV1, ScheduledBlockV1 } from '../contracts'

export interface ValidationIssue {
  code: 'INVALID_TIME' | 'OUTSIDE_DAY' | 'OVERLAP' | 'MISSING_ITEM' | 'DUPLICATE_ITEM' | 'INVALID_DURATION' | 'FIXED_MOVED' | 'LOCK_MOVED'
  message: string
  blockIds?: string[]
  itemId?: string
}

export interface ValidationResult { valid: boolean; issues: ValidationIssue[] }

export function timeToMinutes(time: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(time)
  if (!match) return Number.NaN
  const hour = Number(match[1]); const minute = Number(match[2])
  return hour <= 23 && minute <= 59 ? hour * 60 + minute : Number.NaN
}

export function minutesToTime(minutes: number): string {
  const normalized = ((Math.round(minutes) % 1440) + 1440) % 1440
  return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}`
}

/** Validates generated plans and user moves/resizes with the same boundary rules. */
export function validateSchedule(
  plan: Pick<DayPlanV1, 'preferences' | 'items' | 'blocks' | 'unscheduled'>,
  options: { previousBlocks?: ScheduledBlockV1[]; requireItemAccounting?: boolean } = {},
): ValidationResult {
  const issues: ValidationIssue[] = []
  const startOfDay = timeToMinutes(plan.preferences.dayStart)
  const endOfDay = timeToMinutes(plan.preferences.dayEnd)
  const sorted = [...plan.blocks].sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start) || a.id.localeCompare(b.id))
  for (const block of sorted) {
    const start = timeToMinutes(block.start); const end = timeToMinutes(block.end)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      issues.push({ code: 'INVALID_TIME', message: `${block.title}: enter a valid start and end time with positive duration.`, blockIds: [block.id] })
      continue
    }
    if (start < startOfDay || end > endOfDay) issues.push({ code: 'OUTSIDE_DAY', message: `${block.title} must fit inside ${plan.preferences.dayStart}–${plan.preferences.dayEnd}.`, blockIds: [block.id] })
  }
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!; const current = sorted[i]!
    if (timeToMinutes(current.start) < timeToMinutes(prev.end)) {
      issues.push({ code: 'OVERLAP', message: `Resolve the overlap between “${prev.title}” and “${current.title}”.`, blockIds: [prev.id, current.id] })
    }
  }
  const itemCounts = new Map<string, number>()
  for (const block of plan.blocks) if (block.itemId) itemCounts.set(block.itemId, (itemCounts.get(block.itemId) ?? 0) + 1)
  for (const item of plan.items) {
    const count = itemCounts.get(item.id) ?? 0
    if (count > 1) issues.push({ code: 'DUPLICATE_ITEM', message: `${item.title} appears in more than one scheduled block.`, itemId: item.id })
    if (options.requireItemAccounting && count === 0 && !plan.unscheduled.some((entry) => entry.itemId === item.id)) {
      issues.push({ code: 'MISSING_ITEM', message: `${item.title} is neither scheduled nor listed as unscheduled.`, itemId: item.id })
    }
  }
  for (const previous of options.previousBlocks ?? []) {
    if (!previous.locked && previous.status !== 'done' && previous.kind !== 'appointment') continue
    const current = plan.blocks.find((block) => block.id === previous.id)
    if (!current || current.start !== previous.start || current.end !== previous.end) {
      const fixed = previous.kind === 'appointment' ? 'Fixed appointment' : previous.status === 'done' ? 'Completed block' : 'Locked block'
      issues.push({ code: previous.kind === 'appointment' ? 'FIXED_MOVED' : 'LOCK_MOVED', message: `${fixed} “${previous.title}” must stay at ${previous.start}–${previous.end}.`, blockIds: [previous.id] })
    }
  }
  return { valid: issues.length === 0, issues }
}

export function validateItems(items: DayItemV1[]): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const ids = new Set<string>()
  for (const item of items) {
    if (!item.id.trim() || ids.has(item.id)) issues.push({ code: 'DUPLICATE_ITEM', message: `Item IDs must be unique and non-empty (“${item.title}”).`, itemId: item.id })
    ids.add(item.id)
    if (!Number.isFinite(item.estimateMinutes) || item.estimateMinutes <= 0) issues.push({ code: 'INVALID_DURATION', message: `${item.title} needs an estimate greater than zero minutes.`, itemId: item.id })
    if ((item.fixedStart === undefined) !== (item.fixedEnd === undefined)) issues.push({ code: 'INVALID_TIME', message: `${item.title} needs both a fixed start and end time.`, itemId: item.id })
    if (item.fixedStart !== undefined && item.fixedEnd !== undefined) {
      const s = timeToMinutes(item.fixedStart); const e = timeToMinutes(item.fixedEnd)
      if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) issues.push({ code: 'INVALID_TIME', message: `${item.title} needs a valid fixed interval.`, itemId: item.id })
    }
  }
  return issues
}
