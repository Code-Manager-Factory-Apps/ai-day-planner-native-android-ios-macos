import { useCallback, useEffect, useMemo, useState } from 'react'
import type React from 'react'
import type {
  DayItemV1,
  DayPlanV1,
  Importance,
  LocalTime,
  PlannerComponentActionsV1,
  ScheduledBlockV1,
} from '../contracts'
import { replanRemaining } from '../engine/replan'
import { minutesToTime, timeToMinutes, validateSchedule } from '../engine/validate'
import {
  useTimelineDrag,
  validateBlockMove,
  validateBlockResize,
} from '../hooks/useTimelineDrag'
import { Block } from './Block'
import { PlanReport } from './PlanReport'

export interface TimelineActions extends PlannerComponentActionsV1 {
  onRebalanceLate?: (now: LocalTime, remainingMinutes: Record<string, number>) => void
}

export interface TimelineProps {
  plan: DayPlanV1
  actions: TimelineActions
  now?: LocalTime
  clock?: () => LocalTime
  onNowChange?: (now: LocalTime) => void
  pixelsPerMinute?: number
  stepMinutes?: number
  showReport?: boolean
}

export interface PlanTransitionResult {
  plan: DayPlanV1
  error: string | null
}

const IMPORTANCE_ORDER: Record<Importance, Importance> = {
  could: 'should',
  should: 'must',
  must: 'must',
}

export function formatLocalTime(date: Date, timeZone?: string): LocalTime {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(date)
      const hour = parts.find((part) => part.type === 'hour')?.value
      const minute = parts.find((part) => part.type === 'minute')?.value
      if (hour && minute) return `${hour}:${minute}`
    } catch {
      // Fallback to device local wall time when timeZone is unavailable.
    }
  }
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function subscribeClockResume(onResume: () => void): () => void {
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

export function findActiveBlock(
  blocks: ScheduledBlockV1[],
  now: LocalTime,
): ScheduledBlockV1 | null {
  const inProgress = blocks.find((block) => block.status === 'in-progress')
  if (inProgress) return inProgress
  const nowMin = timeToMinutes(now)
  if (!Number.isFinite(nowMin)) return null
  return (
    blocks.find((block) => {
      if (block.status === 'done') return false
      const startMin = timeToMinutes(block.start)
      const endMin = timeToMinutes(block.end)
      return startMin <= nowMin && nowMin < endMin
    }) ?? null
  )
}

export function applyMoveBlock(
  plan: DayPlanV1,
  blockId: string,
  start: LocalTime,
): PlanTransitionResult {
  const check = validateBlockMove(plan, blockId, start)
  if (!check.valid) return { plan, error: check.reason }
  return {
    plan: {
      ...plan,
      blocks: plan.blocks
        .map((block) =>
          block.id === blockId
            ? { ...block, start: check.nextStart, end: check.nextEnd }
            : block,
        )
        .sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start) || a.id.localeCompare(b.id)),
    },
    error: null,
  }
}

export function applyResizeBlock(
  plan: DayPlanV1,
  blockId: string,
  durationMinutes: number,
  minDurationMinutes = 5,
): PlanTransitionResult {
  const check = validateBlockResize(plan, blockId, durationMinutes, minDurationMinutes)
  if (!check.valid) return { plan, error: check.reason }
  const itemsById = new Map(plan.items.map((item) => [item.id, item]))
  return {
    plan: {
      ...plan,
      blocks: plan.blocks.map((block) => {
        if (block.id !== blockId) return block
        const itemEstimate = block.itemId ? itemsById.get(block.itemId)?.estimateMinutes : undefined
        const previousDuration = Math.max(
          1,
          timeToMinutes(block.end) - timeToMinutes(block.start),
        )
        const originalDurationMinutes =
          block.originalDurationMinutes ?? itemEstimate ?? previousDuration
        return {
          ...block,
          end: check.nextEnd,
          originalDurationMinutes,
          revisedDurationMinutes: check.durationMinutes,
        }
      }),
    },
    error: null,
  }
}

export function applyToggleLock(plan: DayPlanV1, blockId: string): DayPlanV1 {
  return {
    ...plan,
    blocks: plan.blocks.map((block) =>
      block.id === blockId ? { ...block, locked: !block.locked } : block,
    ),
  }
}

export function applySetDone(plan: DayPlanV1, blockId: string, done: boolean): DayPlanV1 {
  return {
    ...plan,
    blocks: plan.blocks.map((block) =>
      block.id === blockId
        ? { ...block, status: done ? 'done' : 'planned' }
        : block,
    ),
  }
}

export function applyBumpImportance(plan: DayPlanV1, itemId: string): DayPlanV1 {
  return {
    ...plan,
    items: plan.items.map((item) =>
      item.id === itemId
        ? { ...item, importance: IMPORTANCE_ORDER[item.importance] }
        : item,
    ),
  }
}

export function applyReplanRemaining(
  plan: DayPlanV1,
  now: LocalTime,
  remainingMinutes?: Record<string, number>,
): { plan: DayPlanV1; errors: string[] } {
  const result = replanRemaining(
    plan,
    remainingMinutes ? { now, remainingMinutes } : { now },
  )
  const seenIds = new Set<string>()
  const uniqueBlocks = result.plan.blocks.filter((block) => {
    if (seenIds.has(block.id)) return false
    seenIds.add(block.id)
    return true
  })
  const dedupedPlan: DayPlanV1 = { ...result.plan, blocks: uniqueBlocks }
  const validation = validateSchedule(dedupedPlan, {
    previousBlocks: plan.blocks,
    requireItemAccounting: true,
  })
  return {
    plan: dedupedPlan,
    errors: validation.issues.map((issue) => issue.message),
  }
}

export function Timeline({
  plan,
  actions,
  now,
  clock,
  onNowChange,
  pixelsPerMinute = 2,
  stepMinutes = 5,
  showReport = true,
}: TimelineProps) {
  const readClock = useCallback(
    () => (clock ? clock() : formatLocalTime(new Date(), plan.timeZone)),
    [clock, plan.timeZone],
  )
  const [liveNow, setLiveNow] = useState<LocalTime>(() => now ?? readClock())

  const refreshClock = useCallback(() => {
    const next = readClock()
    setLiveNow(next)
    onNowChange?.(next)
  }, [onNowChange, readClock])

  useEffect(() => {
    if (now !== undefined) {
      setLiveNow(now)
      return
    }
    refreshClock()
    const timer = setInterval(refreshClock, 30_000)
    const unsubscribe = subscribeClockResume(refreshClock)
    return () => {
      clearInterval(timer)
      unsubscribe()
    }
  }, [now, refreshClock])

  const effectiveNow = now ?? liveNow
  const activeBlock = useMemo(
    () => findActiveBlock(plan.blocks, effectiveNow),
    [effectiveNow, plan.blocks],
  )

  const [lateOpen, setLateOpen] = useState(false)
  const [lateMinutes, setLateMinutes] = useState<string>('30')

  useEffect(() => {
    if (!activeBlock) return
    const remaining = Math.max(
      5,
      timeToMinutes(activeBlock.end) - timeToMinutes(effectiveNow),
    )
    setLateMinutes(String(remaining))
  }, [activeBlock, effectiveNow])

  const {
    dragPreview,
    lastError,
    clearError,
    commitMove,
    commitResize,
    startMovePointer,
    startResizePointer,
    handlePointerMove,
    handlePointerEnd,
    startMoveTouch,
    startResizeTouch,
    handleTouchMove,
    handleTouchEnd,
  } = useTimelineDrag({
    plan,
    pixelsPerMinute,
    stepMinutes,
    onMoveBlock: actions.onMoveBlock,
    onResizeBlock: actions.onResizeBlock,
  })

  const handleCommitTimeEdit = useCallback(
    (blockId: string, start: LocalTime, durationMinutes: number): boolean => {
      const block = plan.blocks.find((entry) => entry.id === blockId)
      if (!block) return false
      const currentDuration = timeToMinutes(block.end) - timeToMinutes(block.start)
      if (start !== block.start) {
        const moved = commitMove(blockId, start)
        if (!moved.valid) return false
      }
      if (durationMinutes !== currentDuration) {
        const resized = commitResize(blockId, durationMinutes)
        if (!resized.valid) return false
      }
      return true
    },
    [commitMove, commitResize, plan.blocks],
  )

  const handleRebalanceSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    const parsed = Math.max(5, Math.round(Number(lateMinutes) || 15))
    const remainingMap: Record<string, number> = {}
    if (activeBlock?.itemId) {
      remainingMap[activeBlock.itemId] = parsed
    }
    if (actions.onRebalanceLate) {
      actions.onRebalanceLate(effectiveNow, remainingMap)
    } else {
      actions.onReplanRemaining(effectiveNow)
    }
    setLateOpen(false)
  }

  const dayStartMin = timeToMinutes(plan.preferences.dayStart)
  const dayEndMin = timeToMinutes(plan.preferences.dayEnd)
  const nowMin = timeToMinutes(effectiveNow)
  const showNowLine =
    Number.isFinite(nowMin) && nowMin >= dayStartMin && nowMin <= dayEndMin
  const nowTopPx = Math.max(0, (nowMin - dayStartMin) * pixelsPerMinute)
  const canvasHeightPx = Math.max(240, (dayEndMin - dayStartMin) * pixelsPerMinute)

  const itemsById = useMemo(
    () => new Map<string, DayItemV1>(plan.items.map((item) => [item.id, item])),
    [plan.items],
  )

  const sortedBlocks = useMemo(
    () =>
      [...plan.blocks].sort(
        (a, b) => timeToMinutes(a.start) - timeToMinutes(b.start) || a.id.localeCompare(b.id),
      ),
    [plan.blocks],
  )

  const hourTicks = useMemo(() => {
    const ticks: LocalTime[] = []
    const firstHour = Math.ceil(dayStartMin / 60) * 60
    for (let m = firstHour; m <= dayEndMin; m += 60) {
      ticks.push(minutesToTime(m))
    }
    return ticks
  }, [dayEndMin, dayStartMin])

  return (
    <section className="timeline-layout" aria-label="Day timeline">
      <div className="timeline-main">
        <header className="timeline-controls" aria-label="Live day controls">
          <div className="timeline-controls__now">
            <span className="timeline-controls__clock" data-testid="timeline-now">
              Now {effectiveNow}
            </span>
            <p className="timeline-controls__active">
              {activeBlock ? (
                <>
                  <strong>{activeBlock.title}</strong> ({activeBlock.start}–{activeBlock.end})
                </>
              ) : (
                'No block active right now'
              )}
            </p>
          </div>

          <div className="timeline-controls__buttons">
            <button
              type="button"
              className="timeline-action timeline-action--primary"
              onClick={() => actions.onReplanRemaining(effectiveNow)}
            >
              Re-plan remaining
            </button>
            <button
              type="button"
              className="timeline-action"
              aria-expanded={lateOpen}
              onClick={() => setLateOpen((prev) => !prev)}
            >
              Running late?
            </button>
            <button
              type="button"
              className="timeline-action"
              onClick={refreshClock}
              aria-label="Refresh clock"
            >
              ↻ Clock
            </button>
          </div>
        </header>

        {lateOpen ? (
          <form className="timeline-rebalance" onSubmit={handleRebalanceSubmit}>
            <label className="timeline-editor__field">
              <span>
                {activeBlock
                  ? `Remaining minutes for “${activeBlock.title}”`
                  : 'Remaining minutes for current work'}
              </span>
              <input
                type="number"
                min={5}
                max={480}
                step={5}
                value={lateMinutes}
                onChange={(event) => setLateMinutes(event.target.value)}
                required
              />
            </label>
            <div className="timeline-editor__buttons">
              <button type="submit" className="timeline-action timeline-action--primary">
                Rebalance from {effectiveNow}
              </button>
              <button
                type="button"
                className="timeline-action"
                onClick={() => setLateOpen(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : null}

        {lastError ? (
          <div className="timeline-alert" role="alert">
            <span>{lastError}</span>
            <button
              type="button"
              className="timeline-action"
              onClick={clearError}
              aria-label="Dismiss schedule error"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        <div
          className="timeline-canvas"
          style={{ '--timeline-height': `${canvasHeightPx}px` } as React.CSSProperties}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
        >
          <div className="timeline-gutter" aria-hidden="true">
            {hourTicks.map((tick) => {
              const topPx = (timeToMinutes(tick) - dayStartMin) * pixelsPerMinute
              return (
                <div
                  key={tick}
                  className="timeline-hour-tick"
                  style={{ '--tick-top': `${topPx}px` } as React.CSSProperties}
                >
                  <span>{tick}</span>
                </div>
              )
            })}
          </div>

          <div className="timeline-track">
            {showNowLine ? (
              <div
                className="timeline-now-line"
                data-now={effectiveNow}
                style={{ '--now-top': `${nowTopPx}px` } as React.CSSProperties}
                aria-label={`Current time ${effectiveNow}`}
              >
                <span className="timeline-now-line__label">Now {effectiveNow}</span>
              </div>
            ) : null}

            {sortedBlocks.map((block) => {
              const item = block.itemId ? itemsById.get(block.itemId) : undefined
              const isActive = activeBlock?.id === block.id
              const isOverdue =
                block.status !== 'done' &&
                (block.kind === 'appointment' || block.locked) &&
                Number.isFinite(nowMin) &&
                timeToMinutes(block.end) <= nowMin
              const isDragging = dragPreview?.blockId === block.id

              return (
                <Block
                  key={block.id}
                  block={block}
                  item={item}
                  isActive={isActive}
                  isOverdue={isOverdue}
                  pixelsPerMinute={pixelsPerMinute}
                  dayStartMinutes={dayStartMin}
                  isDragging={isDragging}
                  previewStart={isDragging ? dragPreview.previewStart : undefined}
                  previewEnd={isDragging ? dragPreview.previewEnd : undefined}
                  onToggleLock={actions.onToggleLock}
                  onSetDone={actions.onSetDone}
                  onBumpImportance={actions.onBumpImportance}
                  onCommitTimeEdit={handleCommitTimeEdit}
                  onStartMovePointer={startMovePointer}
                  onStartResizePointer={startResizePointer}
                  onStartMoveTouch={startMoveTouch}
                  onStartResizeTouch={startResizeTouch}
                />
              )
            })}
          </div>
        </div>
      </div>

      {showReport ? <PlanReport plan={plan} now={effectiveNow} /> : null}
    </section>
  )
}
