import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { DayPlanV1, PlannerComponentActionsV1 } from '../contracts'
import { createSchedule } from '../engine/schedule'
import { formatDurationDelta } from './Block'
import { computePlanSummary } from './PlanReport'
import {
  Timeline,
  applyBumpImportance,
  applyMoveBlock,
  applyReplanRemaining,
  applyResizeBlock,
  applySetDone,
  applyToggleLock,
  findActiveBlock,
  subscribeClockResume,
} from './Timeline'
import { deltaYToMinutes, validateBlockMove, validateBlockResize } from '../hooks/useTimelineDrag'

function buildFixturePlan(): DayPlanV1 {
  const scheduled = createSchedule({
    date: '2026-12-26',
    timeZone: 'Asia/Dhaka',
    preferences: {
      dayStart: '08:00',
      dayEnd: '15:00',
      highEnergyStart: '09:00',
      highEnergyEnd: '12:00',
      mealBreakMinutes: 0,
      breakMinutes: 10,
      maxDeepWorkBlocks: 1,
      bufferMinutes: 0,
      protectFirstHour: false,
    },
    items: [
      {
        id: 'outline',
        title: 'Draft project outline',
        estimateMinutes: 60,
        importance: 'must',
        kind: 'deep-focus',
        doToday: true,
      },
      {
        id: 'standup',
        title: 'Team sync',
        estimateMinutes: 30,
        importance: 'must',
        kind: 'call',
        doToday: true,
        fixedStart: '11:00',
        fixedEnd: '11:30',
      },
      {
        id: 'errands',
        title: 'Post office run',
        estimateMinutes: 45,
        importance: 'should',
        kind: 'errand',
        doToday: true,
      },
      {
        id: 'cleanup',
        title: 'Archive old notes',
        estimateMinutes: 300,
        importance: 'could',
        kind: 'light',
        doToday: false,
      },
    ],
    updatedAt: '2026-12-26T08:00:00+06:00',
  })
  return scheduled.plan
}

const noopActions: PlannerComponentActionsV1 = {
  onMoveBlock: () => {},
  onResizeBlock: () => {},
  onToggleLock: () => {},
  onSetDone: () => {},
  onBumpImportance: () => {},
  onReplanRemaining: () => {},
}

describe('Timeline and interactive day controls', () => {
  it('renders proportional blocks with times, reasons, short-block readability, now line, active block and overflow', () => {
    const plan = buildFixturePlan()
    const outlineBlock = plan.blocks.find((block) => block.itemId === 'outline')!
    const html = renderToStaticMarkup(
      <Timeline plan={plan} actions={noopActions} now={outlineBlock.start} pixelsPerMinute={2} />,
    )

    expect(html).toContain('Draft project outline')
    expect(html).toContain(`${outlineBlock.start}–${outlineBlock.end}`)
    expect(html).toContain(outlineBlock.reason)
    expect(html).toContain('--block-height:120px')
    expect(html).toContain('data-short-block="true"')
    expect(html).toContain('timeline-block--short')
    expect(html).toContain(`data-now="${outlineBlock.start}"`)
    expect(html).toContain('data-active-block="true"')
    expect(html).toContain('Active now')
    expect(html).toContain('Archive old notes')
    expect(html).toContain('Unscheduled (1)')
  })

  it('reverts invalid moves with an explicit reason for overlaps, day bounds and locked/fixed blocks', () => {
    const plan = buildFixturePlan()
    const outlineBlock = plan.blocks.find((block) => block.itemId === 'outline')!
    const appointment = plan.blocks.find((block) => block.kind === 'appointment')!

    const overlapResult = applyMoveBlock(plan, outlineBlock.id, '10:30')
    expect(overlapResult.error).toContain('overlap')
    expect(overlapResult.plan).toBe(plan)

    const outsideDay = validateBlockMove(plan, outlineBlock.id, '14:30')
    expect(outsideDay.valid).toBe(false)
    if (!outsideDay.valid) {
      expect(outsideDay.reason).toContain('08:00–15:00')
    }

    const fixedMove = applyMoveBlock(plan, appointment.id, '12:00')
    expect(fixedMove.error).toContain('Fixed appointment')
    expect(fixedMove.plan).toBe(plan)
  })

  it('retains the new slot after drag move, lock and re-plan', () => {
    const plan = buildFixturePlan()
    const errandsBlock = plan.blocks.find((block) => block.itemId === 'errands')!
    const deltaMin = deltaYToMinutes(60, 2, 5)
    expect(deltaMin).toBe(30)

    const moved = applyMoveBlock(plan, errandsBlock.id, '13:00')
    expect(moved.error).toBeNull()

    const locked = applyToggleLock(moved.plan, errandsBlock.id)
    const replanned = applyReplanRemaining(locked, '09:30')
    expect(replanned.errors).toEqual([])

    const retained = replanned.plan.blocks.find((block) => block.id === errandsBlock.id)
    expect(retained).toMatchObject({
      start: '13:00',
      end: '13:45',
      locked: true,
    })
  })

  it('tracks original estimate and delta on resize and displays shortened minutes in Block and PlanReport', () => {
    const plan = buildFixturePlan()
    const outlineBlock = plan.blocks.find((block) => block.itemId === 'outline')!

    const invalidResize = validateBlockResize(plan, outlineBlock.id, 2, 5)
    expect(invalidResize.valid).toBe(false)

    const resized = applyResizeBlock(plan, outlineBlock.id, 45)
    expect(resized.error).toBeNull()
    const updatedBlock = resized.plan.blocks.find((block) => block.id === outlineBlock.id)!
    expect(updatedBlock.originalDurationMinutes).toBe(60)
    expect(updatedBlock.revisedDurationMinutes).toBe(45)
    expect(formatDurationDelta(updatedBlock)).toBe('Original 60m (−15m)')

    const summary = computePlanSummary(resized.plan, '09:00')
    expect(summary.totalShortenedMinutes).toBe(15)

    const html = renderToStaticMarkup(
      <Timeline plan={resized.plan} actions={noopActions} now="09:00" />,
    )
    expect(html).toContain('Original 60m (−15m)')
    expect(html).toContain('45m of 60m')
  })

  it('reflows only eligible work on completion and running-late rebalance while preserving done, locked and fixed blocks', () => {
    let plan = buildFixturePlan()
    const outlineBlock = plan.blocks.find((block) => block.itemId === 'outline')!
    const errandsBlock = plan.blocks.find((block) => block.itemId === 'errands')!
    const appointment = plan.blocks.find((block) => block.kind === 'appointment')!

    plan = applySetDone(plan, outlineBlock.id, true)
    plan = applyBumpImportance(plan, 'errands')
    expect(plan.items.find((item) => item.id === 'errands')?.importance).toBe('must')

    const rebalanced = applyReplanRemaining(plan, '10:30', { errands: 25 })
    expect(rebalanced.errors).toEqual([])

    const doneOutline = rebalanced.plan.blocks.find((block) => block.id === outlineBlock.id)!
    const keptAppointment = rebalanced.plan.blocks.find((block) => block.id === appointment.id)!
    const reflowedErrands = rebalanced.plan.blocks.find((block) => block.id === errandsBlock.id)!

    expect(doneOutline).toMatchObject({
      start: outlineBlock.start,
      end: outlineBlock.end,
      status: 'done',
    })
    expect(keptAppointment).toMatchObject({
      start: appointment.start,
      end: appointment.end,
    })
    expect(reflowedErrands.start >= '10:30').toBe(true)
    expect(reflowedErrands.start === '10:30' || reflowedErrands.start >= '11:30').toBe(true)
  })

  it('identifies active blocks and refreshes the clock when the app resumes', () => {
    const plan = buildFixturePlan()
    const outlineBlock = plan.blocks.find((block) => block.itemId === 'outline')!
    expect(findActiveBlock(plan.blocks, outlineBlock.start)?.id).toBe(outlineBlock.id)

    const listeners = new Map<string, Set<() => void>>()
    const addListener = (type: string, fn: () => void) => {
      const set = listeners.get(type) ?? new Set()
      set.add(fn)
      listeners.set(type, set)
    }
    const removeListener = (type: string, fn: () => void) => {
      listeners.get(type)?.delete(fn)
    }

    vi.stubGlobal('window', {
      addEventListener: addListener,
      removeEventListener: removeListener,
    })
    vi.stubGlobal('document', {
      visibilityState: 'hidden',
      addEventListener: addListener,
      removeEventListener: removeListener,
    })

    const onResume = vi.fn()
    const unsubscribe = subscribeClockResume(onResume)

    // Hidden visibilitychange does not trigger refresh.
    listeners.get('visibilitychange')?.forEach((fn) => fn())
    expect(onResume).toHaveBeenCalledTimes(0)

    // Becoming visible or regaining focus refreshes the clock.
    ;(globalThis.document as { visibilityState: string }).visibilityState = 'visible'
    listeners.get('visibilitychange')?.forEach((fn) => fn())
    listeners.get('focus')?.forEach((fn) => fn())
    listeners.get('pageshow')?.forEach((fn) => fn())
    expect(onResume).toHaveBeenCalledTimes(3)

    unsubscribe()
    vi.unstubAllGlobals()
  })
})
