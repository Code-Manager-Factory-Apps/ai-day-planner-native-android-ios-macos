import type { DayItemV1, DayPlanV1, DayPreferencesV1, ScheduledBlockV1, UnscheduledItemV1 } from '../contracts'
import { minutesToTime, timeToMinutes, validateItems, validateSchedule, type ValidationIssue } from './validate'

export interface ScheduleInput {
  date: string
  timeZone: string
  preferences: DayPreferencesV1
  items: DayItemV1[]
  /** Existing reservations, used for locked work and re-planning. */
  anchors?: ScheduledBlockV1[]
  now?: string
  updatedAt?: string
}
export interface ScheduleResult { plan: DayPlanV1; errors: ValidationIssue[] }

type Span = { start: number; end: number }
const importanceRank = { must: 0, should: 1, could: 2 } as const

function overlaps(a: Span, b: Span): boolean { return a.start < b.end && b.start < a.end }
function blockSpan(block: ScheduledBlockV1): Span { return { start: timeToMinutes(block.start), end: timeToMinutes(block.end) } }
function makeBlock(id: string, title: string, kind: ScheduledBlockV1['kind'], start: number, end: number, reason: string, itemId?: string, status: ScheduledBlockV1['status'] = 'planned', locked = false): ScheduledBlockV1 {
  return { id, title, kind, start: minutesToTime(start), end: minutesToTime(end), status, locked, reason, ...(itemId ? { itemId } : {}) }
}
function rangesFree(dayStart: number, dayEnd: number, reservations: Span[]): Span[] {
  const sorted = reservations.filter((r) => r.end > dayStart && r.start < dayEnd).map((r) => ({ start: Math.max(dayStart, r.start), end: Math.min(dayEnd, r.end) })).sort((a, b) => a.start - b.start)
  const result: Span[] = []; let cursor = dayStart
  for (const range of sorted) { if (range.start > cursor) result.push({ start: cursor, end: range.start }); cursor = Math.max(cursor, range.end) }
  if (cursor < dayEnd) result.push({ start: cursor, end: dayEnd })
  return result
}

function orderItems(items: DayItemV1[], cutoff: number): DayItemV1[] {
  return items.filter((item) => item.fixedStart === undefined).map((item, index) => ({ item, index })).sort((a, b) => {
    const ad = a.item.dueAt ? timeToMinutes(a.item.dueAt) : cutoff
    const bd = b.item.dueAt ? timeToMinutes(b.item.dueAt) : cutoff
    return ad - bd || importanceRank[a.item.importance] - importanceRank[b.item.importance] || Number(b.item.doToday) - Number(a.item.doToday) || a.index - b.index
  }).map(({ item }) => item)
}

/** Deterministic local scheduler. All times are local wall-clock minutes; intervals are [start,end). */
export function createSchedule(input: ScheduleInput): ScheduleResult {
  const p = input.preferences; const dayStart = timeToMinutes(p.dayStart); const dayEnd = timeToMinutes(p.dayEnd)
  const errors = validateItems(input.items)
  if (!Number.isFinite(dayStart) || !Number.isFinite(dayEnd) || dayEnd <= dayStart) errors.push({ code: 'INVALID_TIME', message: 'Set a day end later than the day start.' })
  for (const item of input.items) if (item.fixedStart && item.fixedEnd) {
    const start = timeToMinutes(item.fixedStart); const end = timeToMinutes(item.fixedEnd)
    if (start < dayStart || end > dayEnd) errors.push({ code: 'OUTSIDE_DAY', message: `${item.title} must fit inside ${p.dayStart}–${p.dayEnd}.`, itemId: item.id })
  }
  if (errors.length) return { plan: { date: input.date, timeZone: input.timeZone, preferences: p, items: input.items, blocks: [], unscheduled: [], updatedAt: input.updatedAt ?? new Date(0).toISOString() }, errors }

  const blocks: ScheduledBlockV1[] = [...(input.anchors ?? [])]
  const unscheduled: UnscheduledItemV1[] = []
  const reservations: Span[] = blocks.map(blockSpan)
  for (const item of input.items) if (item.fixedStart && item.fixedEnd) {
    const start = timeToMinutes(item.fixedStart); const end = timeToMinutes(item.fixedEnd)
    blocks.push(makeBlock(`appointment-${item.id}`, item.title, 'appointment', start, end, `Fixed appointment kept at ${item.fixedStart}–${item.fixedEnd}.`, item.id)); reservations.push({ start, end })
  }
  if (p.mealBreakMinutes > 0) {
    const mealStart = Math.round((dayStart + dayEnd - p.mealBreakMinutes) / 2)
    const meal = { start: mealStart, end: mealStart + p.mealBreakMinutes }
    if (meal.end <= dayEnd && !reservations.some((r) => overlaps(r, meal))) {
      blocks.push(makeBlock('meal-break', 'Meal break', 'break', meal.start, meal.end, 'Reserved mid-day for a meal and recovery.'))
      reservations.push(meal)
    } else {
      const conflict = blocks.find((block) => overlaps(blockSpan(block), meal))
      errors.push({ code: conflict ? 'OVERLAP' : 'OUTSIDE_DAY', message: conflict
        ? `The mid-day meal (${minutesToTime(meal.start)}–${minutesToTime(meal.end)}) overlaps “${conflict.title}”. Move the appointment or adjust the meal duration.`
        : 'The configured meal break does not fit inside the day window.' , ...(conflict ? { blockIds: [conflict.id] } : {}) })
    }
  }
  if (p.protectFirstHour) reservations.push({ start: dayStart, end: Math.min(dayStart + 60, dayEnd) })
  const now = input.now ? timeToMinutes(input.now) : dayStart
  const cutoff = Math.min(dayEnd, now)
  const scheduledFlexible: ScheduledBlockV1[] = []
  let deepSinceBreak = 0
  let previousKind: DayItemV1['kind'] | undefined
  let orderFloor = Math.max(dayStart, cutoff)
  const orderedItems = orderItems(input.items, dayEnd)
  for (let itemIndex = 0; itemIndex < orderedItems.length; itemIndex++) {
    const item = orderedItems[itemIndex]!
    let best: { start: number; score: number } | undefined
    const duration = item.estimateMinutes
    const deadline = item.dueAt ? timeToMinutes(item.dueAt) : dayEnd
    const energyStart = timeToMinutes(p.highEnergyStart); const energyEnd = timeToMinutes(p.highEnergyEnd)
    const freeNow = rangesFree(Math.max(dayStart, cutoff), dayEnd, reservations)
    for (const span of freeNow) for (let start = Math.max(span.start, orderFloor); start + duration <= Math.min(span.end, deadline); start++) {
      const end = start + duration
      const energyOverlap = Math.max(0, Math.min(end, energyEnd) - Math.max(start, energyStart))
      const demanding = item.kind === 'deep-focus' || item.importance === 'must'
      const energyPenalty = demanding ? (duration - energyOverlap) * 2 : energyOverlap * 0.18
      const nearSame = scheduledFlexible.some((b) => timeToMinutes(b.end) === start || timeToMinutes(b.start) === end)
      const batchPenalty = previousKind === item.kind && nearSame ? -24 : 0
      const score = start + energyPenalty + batchPenalty
      if (!best || score < best.score || (score === best.score && start < best.start)) best = { start, score }
    }
    if (!best) {
      unscheduled.push({ itemId: item.id, estimateMinutes: duration, reason: item.dueAt && timeToMinutes(item.dueAt) < dayEnd ? `No ${duration}-minute opening remains before the ${item.dueAt} deadline.` : `Only ${Math.max(0, dayEnd - cutoff)} minutes are available after reservations; ${duration} minutes are needed.` })
      continue
    }
    const end = best.start + duration
    const high = best.start < timeToMinutes(p.highEnergyEnd) && end > timeToMinutes(p.highEnergyStart)
    const reason = `${item.importance[0]!.toUpperCase()}${item.importance.slice(1)} priority${item.doToday ? ', marked for today' : ''}${item.dueAt ? `, due ${item.dueAt}` : ''}; ${high && (item.kind === 'deep-focus' || item.importance === 'must') ? 'placed in the high-energy window' : 'placed in the earliest suitable opening'}${previousKind === item.kind ? ' beside compatible work' : ''}.`
    const task = makeBlock(`task-${item.id}`, item.title, 'task', best.start, end, reason, item.id)
    scheduledFlexible.push(task); blocks.push(task); reservations.push({ start: best.start, end })
    orderFloor = end
    if (item.kind === 'deep-focus') deepSinceBreak++
    previousKind = item.kind
    // Support blocks are real reservations and only added when a contiguous opening exists.
    const needsRecovery = p.breakMinutes > 0 && p.maxDeepWorkBlocks > 0 && deepSinceBreak >= p.maxDeepWorkBlocks
    const batchesNext = orderedItems[itemIndex + 1]?.kind === item.kind
    const supportLength = needsRecovery ? p.breakMinutes : (!batchesNext && p.bufferMinutes > 0 ? p.bufferMinutes : 0)
    const supportEnd = end + supportLength
    if (supportLength && supportEnd <= dayEnd && !reservations.some((r) => overlaps(r, { start: end, end: supportEnd }))) {
      const isRecovery = needsRecovery
      blocks.push(makeBlock(`${isRecovery ? 'recovery' : 'buffer'}-${item.id}`, isRecovery ? 'Recovery break' : 'Buffer', isRecovery ? 'break' : 'buffer', end, supportEnd,
        isRecovery ? `Recovery after ${deepSinceBreak} demanding blocks.` : `Transition buffer after ${item.title}.`))
      reservations.push({ start: end, end: supportEnd })
      if (isRecovery) deepSinceBreak = 0
    }
  }
  blocks.sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start) || a.id.localeCompare(b.id))
  const plan: DayPlanV1 = { date: input.date, timeZone: input.timeZone, preferences: p, items: input.items, blocks, unscheduled, updatedAt: input.updatedAt ?? new Date(0).toISOString() }
  const validation = validateSchedule(plan, { requireItemAccounting: true })
  return { plan, errors: [...errors, ...validation.issues] }
}
