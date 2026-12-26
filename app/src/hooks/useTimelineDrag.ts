import { useCallback, useState } from 'react'
import type React from 'react'
import type { DayPlanV1, LocalTime, ScheduledBlockV1 } from '../contracts'
import { minutesToTime, timeToMinutes, validateSchedule } from '../engine/validate'

export type DragMode = 'move' | 'resize'

export interface DragPreview {
  blockId: string
  mode: DragMode
  previewStart: LocalTime
  previewEnd: LocalTime
}

export interface ValidationOutcome {
  valid: boolean
  reason: string | null
}

export interface UseTimelineDragOptions {
  plan: DayPlanV1
  pixelsPerMinute: number
  stepMinutes?: number
  minDurationMinutes?: number
  onMoveBlock: (blockId: string, start: LocalTime) => void
  onResizeBlock: (blockId: string, durationMinutes: number) => void
}

interface ActiveDrag extends DragPreview {
  startClientY: number
  originStartMin: number
  originDurationMin: number
  pointerId: number | null
}

export function snapMinutes(minutes: number, stepMinutes = 5): number {
  const step = Math.max(1, stepMinutes)
  return Math.round(minutes / step) * step
}

export function deltaYToMinutes(deltaY: number, pixelsPerMinute: number, stepMinutes = 5): number {
  if (pixelsPerMinute <= 0) return 0
  return snapMinutes(deltaY / pixelsPerMinute, stepMinutes)
}

function canMutateBlock(block: ScheduledBlockV1): string | null {
  if (block.kind === 'appointment') {
    return `Fixed appointment “${block.title}” cannot be moved or resized.`
  }
  if (block.status === 'done') {
    return `Completed block “${block.title}” is frozen.`
  }
  if (block.locked) {
    return `Locked block “${block.title}” must stay at ${block.start}–${block.end} until unlocked.`
  }
  return null
}

export function validateBlockMove(
  plan: DayPlanV1,
  blockId: string,
  newStart: LocalTime,
): { valid: true; nextStart: LocalTime; nextEnd: LocalTime } | { valid: false; reason: string } {
  const block = plan.blocks.find((entry) => entry.id === blockId)
  if (!block) return { valid: false, reason: 'Block was not found in the current plan.' }

  const frozenReason = canMutateBlock(block)
  if (frozenReason) return { valid: false, reason: frozenReason }

  const startMin = timeToMinutes(newStart)
  const originStart = timeToMinutes(block.start)
  const originEnd = timeToMinutes(block.end)
  const duration = originEnd - originStart
  if (!Number.isFinite(startMin) || duration <= 0) {
    return { valid: false, reason: `Enter a valid start time for “${block.title}”.` }
  }

  const endMin = startMin + duration
  if (endMin > 24 * 60) {
    return { valid: false, reason: `“${block.title}” cannot extend past midnight.` }
  }

  const nextStart = minutesToTime(startMin)
  const nextEnd = minutesToTime(endMin)
  const nextBlocks = plan.blocks.map((entry) =>
    entry.id === blockId ? { ...entry, start: nextStart, end: nextEnd } : entry,
  )
  const check = validateSchedule(
    { ...plan, blocks: nextBlocks },
    { previousBlocks: plan.blocks, requireItemAccounting: false },
  )
  if (!check.valid) {
    return { valid: false, reason: check.issues[0]?.message ?? 'Move conflicts with the schedule.' }
  }
  return { valid: true, nextStart, nextEnd }
}

export function validateBlockResize(
  plan: DayPlanV1,
  blockId: string,
  durationMinutes: number,
  minDurationMinutes = 5,
): { valid: true; durationMinutes: number; nextEnd: LocalTime } | { valid: false; reason: string } {
  const block = plan.blocks.find((entry) => entry.id === blockId)
  if (!block) return { valid: false, reason: 'Block was not found in the current plan.' }

  const frozenReason = canMutateBlock(block)
  if (frozenReason) return { valid: false, reason: frozenReason }

  if (!Number.isFinite(durationMinutes) || durationMinutes < minDurationMinutes) {
    return { valid: false, reason: `“${block.title}” must be at least ${minDurationMinutes} minutes.` }
  }

  const startMin = timeToMinutes(block.start)
  const roundedDuration = Math.round(durationMinutes)
  const endMin = startMin + roundedDuration
  if (endMin > 24 * 60) {
    return { valid: false, reason: `“${block.title}” cannot extend past midnight.` }
  }

  const nextEnd = minutesToTime(endMin)
  const nextBlocks = plan.blocks.map((entry) =>
    entry.id === blockId ? { ...entry, end: nextEnd } : entry,
  )
  const check = validateSchedule(
    { ...plan, blocks: nextBlocks },
    { previousBlocks: plan.blocks, requireItemAccounting: false },
  )
  if (!check.valid) {
    return { valid: false, reason: check.issues[0]?.message ?? 'Resize conflicts with the schedule.' }
  }
  return { valid: true, durationMinutes: roundedDuration, nextEnd }
}

export function useTimelineDrag({
  plan,
  pixelsPerMinute,
  stepMinutes = 5,
  minDurationMinutes = 5,
  onMoveBlock,
  onResizeBlock,
}: UseTimelineDragOptions) {
  const [activeDrag, setActiveDrag] = useState<ActiveDrag | null>(null)
  const [lastError, setLastError] = useState<string | null>(null)

  const clearError = useCallback(() => setLastError(null), [])

  const beginDrag = useCallback(
    (blockId: string, mode: DragMode, clientY: number, pointerId: number | null) => {
      const block = plan.blocks.find((entry) => entry.id === blockId)
      if (!block) return
      const frozenReason = canMutateBlock(block)
      if (frozenReason) {
        setLastError(frozenReason)
        return
      }
      const originStartMin = timeToMinutes(block.start)
      const originEndMin = timeToMinutes(block.end)
      setLastError(null)
      setActiveDrag({
        blockId,
        mode,
        startClientY: clientY,
        originStartMin,
        originDurationMin: Math.max(minDurationMinutes, originEndMin - originStartMin),
        previewStart: block.start,
        previewEnd: block.end,
        pointerId,
      })
    },
    [minDurationMinutes, plan.blocks],
  )

  const updateDrag = useCallback(
    (clientY: number) => {
      setActiveDrag((current) => {
        if (!current) return null
        const deltaMin = deltaYToMinutes(clientY - current.startClientY, pixelsPerMinute, stepMinutes)
        if (current.mode === 'move') {
          const dayStartMin = timeToMinutes(plan.preferences.dayStart)
          const dayEndMin = timeToMinutes(plan.preferences.dayEnd)
          const clampedStart = Math.max(
            dayStartMin,
            Math.min(dayEndMin - current.originDurationMin, current.originStartMin + deltaMin),
          )
          return {
            ...current,
            previewStart: minutesToTime(clampedStart),
            previewEnd: minutesToTime(clampedStart + current.originDurationMin),
          }
        }
        const nextDuration = Math.max(minDurationMinutes, current.originDurationMin + deltaMin)
        const dayEndMin = timeToMinutes(plan.preferences.dayEnd)
        const maxDuration = Math.max(minDurationMinutes, dayEndMin - current.originStartMin)
        const clampedDuration = Math.min(maxDuration, nextDuration)
        return {
          ...current,
          previewStart: minutesToTime(current.originStartMin),
          previewEnd: minutesToTime(current.originStartMin + clampedDuration),
        }
      })
    },
    [minDurationMinutes, pixelsPerMinute, plan.preferences.dayEnd, plan.preferences.dayStart, stepMinutes],
  )

  const commitMove = useCallback(
    (blockId: string, start: LocalTime): ValidationOutcome => {
      const result = validateBlockMove(plan, blockId, start)
      if (!result.valid) {
        setLastError(result.reason)
        return { valid: false, reason: result.reason }
      }
      setLastError(null)
      onMoveBlock(blockId, result.nextStart)
      return { valid: true, reason: null }
    },
    [onMoveBlock, plan],
  )

  const commitResize = useCallback(
    (blockId: string, durationMinutes: number): ValidationOutcome => {
      const result = validateBlockResize(plan, blockId, durationMinutes, minDurationMinutes)
      if (!result.valid) {
        setLastError(result.reason)
        return { valid: false, reason: result.reason }
      }
      setLastError(null)
      onResizeBlock(blockId, result.durationMinutes)
      return { valid: true, reason: null }
    },
    [minDurationMinutes, onResizeBlock, plan],
  )

  const finishDrag = useCallback(() => {
    if (!activeDrag) return
    const { blockId, mode, previewStart, previewEnd } = activeDrag
    setActiveDrag(null)
    if (mode === 'move') {
      commitMove(blockId, previewStart)
    } else {
      const duration = timeToMinutes(previewEnd) - timeToMinutes(previewStart)
      commitResize(blockId, duration)
    }
  }, [activeDrag, commitMove, commitResize])

  const cancelDrag = useCallback(() => {
    setActiveDrag(null)
  }, [])

  const startMovePointer = useCallback(
    (blockId: string, event: React.PointerEvent<HTMLElement>) => {
      event.preventDefault()
      event.currentTarget.setPointerCapture?.(event.pointerId)
      beginDrag(blockId, 'move', event.clientY, event.pointerId)
    },
    [beginDrag],
  )

  const startResizePointer = useCallback(
    (blockId: string, event: React.PointerEvent<HTMLElement>) => {
      event.preventDefault()
      event.stopPropagation()
      event.currentTarget.setPointerCapture?.(event.pointerId)
      beginDrag(blockId, 'resize', event.clientY, event.pointerId)
    },
    [beginDrag],
  )

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (!activeDrag) return
      if (activeDrag.pointerId !== null && event.pointerId !== activeDrag.pointerId) return
      updateDrag(event.clientY)
    },
    [activeDrag, updateDrag],
  )

  const handlePointerEnd = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (!activeDrag) return
      if (activeDrag.pointerId !== null && event.pointerId !== activeDrag.pointerId) return
      finishDrag()
    },
    [activeDrag, finishDrag],
  )

  const startMoveTouch = useCallback(
    (blockId: string, event: React.TouchEvent<HTMLElement>) => {
      const touch = event.touches[0]
      if (!touch) return
      beginDrag(blockId, 'move', touch.clientY, null)
    },
    [beginDrag],
  )

  const startResizeTouch = useCallback(
    (blockId: string, event: React.TouchEvent<HTMLElement>) => {
      event.stopPropagation()
      const touch = event.touches[0]
      if (!touch) return
      beginDrag(blockId, 'resize', touch.clientY, null)
    },
    [beginDrag],
  )

  const handleTouchMove = useCallback(
    (event: React.TouchEvent<HTMLElement>) => {
      if (!activeDrag) return
      const touch = event.touches[0]
      if (!touch) return
      updateDrag(touch.clientY)
    },
    [activeDrag, updateDrag],
  )

  const handleTouchEnd = useCallback(() => {
    if (!activeDrag) return
    finishDrag()
  }, [activeDrag, finishDrag])

  const dragPreview: DragPreview | null = activeDrag
    ? {
        blockId: activeDrag.blockId,
        mode: activeDrag.mode,
        previewStart: activeDrag.previewStart,
        previewEnd: activeDrag.previewEnd,
      }
    : null

  return {
    dragPreview,
    lastError,
    clearError,
    commitMove,
    commitResize,
    cancelDrag,
    startMovePointer,
    startResizePointer,
    handlePointerMove,
    handlePointerEnd,
    startMoveTouch,
    startResizeTouch,
    handleTouchMove,
    handleTouchEnd,
  }
}
