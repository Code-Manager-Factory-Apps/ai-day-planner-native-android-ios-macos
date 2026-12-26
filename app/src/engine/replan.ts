import type { DayPlanV1, DayItemV1 } from '../contracts'
import { createSchedule } from './schedule'
import { timeToMinutes, validateSchedule } from './validate'

export interface ReplanOptions {
  now: string
  updatedAt?: string
  /** Remaining effort in minutes for active or late tasks. */
  remainingMinutes?: Record<string, number>
}

/** Rebuilds only flexible, unfinished work from now onward while freezing completed, pinned and fixed blocks. */
export function replanRemaining(plan: DayPlanV1, options: ReplanOptions) {
  const fixedItems = new Set(plan.items.filter((item) => item.fixedStart !== undefined).map((item) => item.id))
  const frozen = plan.blocks.filter((block) => block.status === 'done' || block.locked || block.kind === 'appointment' || (block.itemId && fixedItems.has(block.itemId)))
  const frozenItemIds = new Set(frozen.flatMap((block) => block.itemId ? [block.itemId] : []))
  const remainingItems: DayItemV1[] = plan.items.filter((item) => !fixedItems.has(item.id) && !frozenItemIds.has(item.id)).map((item) => {
    const remaining = options.remainingMinutes?.[item.id]
    return remaining !== undefined && remaining > 0 ? { ...item, estimateMinutes: Math.ceil(remaining) } : item
  })
  const generated = createSchedule({
    date: plan.date,
    timeZone: plan.timeZone,
    preferences: plan.preferences,
    items: plan.items.filter((item) => fixedItems.has(item.id) && !frozenItemIds.has(item.id)),
    anchors: frozen,
    now: options.now,
    updatedAt: options.updatedAt ?? plan.updatedAt,
  })
  // The scheduler receives just appointments as items; flexible work is added separately so done items stay accounted.
  const flexible = createSchedule({
    date: plan.date,
    timeZone: plan.timeZone,
    preferences: { ...plan.preferences, mealBreakMinutes: 0 },
    items: remainingItems,
    anchors: [...frozen, ...generated.plan.blocks.filter((block) => block.kind === 'appointment'), ...generated.plan.blocks.filter((block) => block.id === 'meal-break')],
    now: options.now,
    updatedAt: options.updatedAt ?? plan.updatedAt,
  })
  const blocks = [...flexible.plan.blocks]
  const unscheduled = flexible.plan.unscheduled
  const accounted = new Set(blocks.flatMap((block) => block.itemId ? [block.itemId] : []))
  for (const item of plan.items) if (!accounted.has(item.id) && !unscheduled.some((entry) => entry.itemId === item.id)) {
    if (fixedItems.has(item.id)) unscheduled.push({ itemId: item.id, estimateMinutes: item.estimateMinutes, reason: 'Fixed appointment was retained for review because its interval conflicts with another reservation.' })
    else unscheduled.push({ itemId: item.id, estimateMinutes: item.estimateMinutes, reason: 'No remaining time is available after now and the preserved blocks.' })
  }
  blocks.sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start) || a.id.localeCompare(b.id))
  const result: DayPlanV1 = { ...plan, blocks, unscheduled, updatedAt: options.updatedAt ?? plan.updatedAt }
  return { plan: result, errors: [...generated.errors, ...flexible.errors, ...validateSchedule(result, { previousBlocks: frozen, requireItemAccounting: true }).issues] }
}
