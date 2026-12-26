import { useEffect, useState } from 'react'
import type React from 'react'
import type { DayItemV1, LocalTime, ScheduledBlockV1 } from '../contracts'
import { timeToMinutes } from '../engine/validate'

export interface BlockProps {
  block: ScheduledBlockV1
  item?: DayItemV1 | undefined
  isActive: boolean
  isOverdue: boolean
  pixelsPerMinute: number
  dayStartMinutes: number
  isDragging?: boolean
  previewStart?: LocalTime | undefined
  previewEnd?: LocalTime | undefined
  onToggleLock: (blockId: string) => void
  onSetDone: (blockId: string, done: boolean) => void
  onBumpImportance: (itemId: string) => void
  onCommitTimeEdit: (blockId: string, start: LocalTime, durationMinutes: number) => boolean
  onStartMovePointer?: (blockId: string, event: React.PointerEvent<HTMLElement>) => void
  onStartResizePointer?: (blockId: string, event: React.PointerEvent<HTMLElement>) => void
  onStartMoveTouch?: (blockId: string, event: React.TouchEvent<HTMLElement>) => void
  onStartResizeTouch?: (blockId: string, event: React.TouchEvent<HTMLElement>) => void
}

export function formatDurationDelta(block: ScheduledBlockV1): string | null {
  if (block.originalDurationMinutes === undefined) return null
  const currentDuration =
    block.revisedDurationMinutes ??
    Math.max(0, timeToMinutes(block.end) - timeToMinutes(block.start))
  const delta = currentDuration - block.originalDurationMinutes
  if (delta === 0) return null
  const sign = delta > 0 ? '+' : '−'
  return `Original ${block.originalDurationMinutes}m (${sign}${Math.abs(delta)}m)`
}

const IMPORTANCE_LABEL: Record<DayItemV1['importance'], string> = {
  must: 'Must',
  should: 'Should',
  could: 'Could',
}

const KIND_LABEL: Record<ScheduledBlockV1['kind'], string> = {
  task: 'Task',
  appointment: 'Fixed',
  break: 'Break',
  buffer: 'Buffer',
}

export function Block({
  block,
  item,
  isActive,
  isOverdue,
  pixelsPerMinute,
  dayStartMinutes,
  isDragging = false,
  previewStart,
  previewEnd,
  onToggleLock,
  onSetDone,
  onBumpImportance,
  onCommitTimeEdit,
  onStartMovePointer,
  onStartResizePointer,
  onStartMoveTouch,
  onStartResizeTouch,
}: BlockProps) {
  const displayStart = previewStart ?? block.start
  const displayEnd = previewEnd ?? block.end
  const startMin = timeToMinutes(displayStart)
  const endMin = timeToMinutes(displayEnd)
  const durationMinutes = Math.max(1, endMin - startMin)
  const isShort = durationMinutes <= 20
  const isDone = block.status === 'done'
  const canDragOrResize = block.kind !== 'appointment' && !isDone && !block.locked

  const [editing, setEditing] = useState(false)
  const [draftStart, setDraftStart] = useState<LocalTime>(block.start)
  const [draftDuration, setDraftDuration] = useState<string>(String(durationMinutes))

  useEffect(() => {
    setDraftStart(block.start)
    setDraftDuration(String(Math.max(1, timeToMinutes(block.end) - timeToMinutes(block.start))))
  }, [block.end, block.start])

  const topPx = Math.max(0, (startMin - dayStartMinutes) * pixelsPerMinute)
  const proportionalHeightPx = durationMinutes * pixelsPerMinute
  const deltaSummary = formatDurationDelta(block)

  const handleEditSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    const parsedDuration = Number(draftDuration)
    const ok = onCommitTimeEdit(block.id, draftStart, parsedDuration)
    if (ok) {
      setEditing(false)
    }
  }

  const classNames = [
    'timeline-block',
    `timeline-block--${block.kind}`,
    isShort ? 'timeline-block--short' : '',
    isActive ? 'timeline-block--active' : '',
    isDone ? 'timeline-block--done' : '',
    block.locked ? 'timeline-block--locked' : '',
    isOverdue || block.status === 'missed' ? 'timeline-block--overdue' : '',
    isDragging ? 'timeline-block--dragging' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <article
      className={classNames}
      data-block-id={block.id}
      data-block-kind={block.kind}
      data-short-block={isShort ? 'true' : 'false'}
      data-active-block={isActive ? 'true' : 'false'}
      style={
        {
          '--block-top': `${topPx}px`,
          '--block-height': `${proportionalHeightPx}px`,
        } as React.CSSProperties
      }
      aria-label={`${block.title}, ${displayStart} to ${displayEnd}, ${durationMinutes} minutes`}
    >
      <div className="timeline-block__header">
        <div className="timeline-block__time-group">
          <span className="timeline-block__time">
            {displayStart}–{displayEnd}
          </span>
          <span className="timeline-block__duration">{durationMinutes}m</span>
          {deltaSummary ? (
            <span className="timeline-block__delta" data-testid="block-delta">
              {deltaSummary}
            </span>
          ) : null}
        </div>
        <div className="timeline-block__badges">
          <span className="timeline-badge">{KIND_LABEL[block.kind]}</span>
          {item ? (
            <span className={`timeline-badge timeline-badge--${item.importance}`}>
              {IMPORTANCE_LABEL[item.importance]}
            </span>
          ) : null}
          {isActive ? <span className="timeline-badge timeline-badge--active">Active now</span> : null}
          {block.locked ? <span className="timeline-badge timeline-badge--locked">Locked</span> : null}
          {isDone ? <span className="timeline-badge timeline-badge--done">Done</span> : null}
          {isOverdue || block.status === 'missed' ? (
            <span className="timeline-badge timeline-badge--overdue">Needs review</span>
          ) : null}
        </div>
      </div>

      <div className="timeline-block__body">
        <h3 className="timeline-block__title">{block.title}</h3>
        <p className="timeline-block__reason">{block.reason}</p>
      </div>

      <div className="timeline-block__actions">
        {canDragOrResize ? (
          <button
            type="button"
            className="timeline-action timeline-block__drag-handle"
            aria-label={`Move ${block.title}`}
            onPointerDown={(event) => onStartMovePointer?.(block.id, event)}
            onTouchStart={(event) => onStartMoveTouch?.(block.id, event)}
          >
            ⋮⋮ Move
          </button>
        ) : null}

        {(block.kind === 'task' || block.kind === 'appointment') ? (
          <button
            type="button"
            className="timeline-action"
            aria-pressed={isDone}
            onClick={() => onSetDone(block.id, !isDone)}
          >
            {isDone ? 'Done ✓' : 'Mark done'}
          </button>
        ) : null}

        {block.kind !== 'appointment' ? (
          <button
            type="button"
            className="timeline-action"
            aria-pressed={block.locked}
            onClick={() => onToggleLock(block.id)}
          >
            {block.locked ? 'Unlock' : 'Lock'}
          </button>
        ) : null}

        {item && item.importance !== 'must' && !isDone ? (
          <button
            type="button"
            className="timeline-action"
            onClick={() => onBumpImportance(item.id)}
          >
            Bump priority
          </button>
        ) : null}

        {canDragOrResize ? (
          <button
            type="button"
            className="timeline-action"
            aria-expanded={editing}
            onClick={() => setEditing((prev) => !prev)}
          >
            {editing ? 'Close time edit' : 'Edit time'}
          </button>
        ) : null}
      </div>

      {editing ? (
        <form className="timeline-block__editor" onSubmit={handleEditSubmit}>
          <label className="timeline-editor__field">
            <span>Start</span>
            <input
              type="time"
              value={draftStart}
              onChange={(event) => setDraftStart(event.target.value)}
              required
            />
          </label>
          <label className="timeline-editor__field">
            <span>Minutes</span>
            <input
              type="number"
              min={5}
              max={720}
              step={5}
              value={draftDuration}
              onChange={(event) => setDraftDuration(event.target.value)}
              required
            />
          </label>
          <div className="timeline-editor__buttons">
            <button type="submit" className="timeline-action timeline-action--primary">
              Apply
            </button>
            <button
              type="button"
              className="timeline-action"
              onClick={() => {
                setDraftStart(block.start)
                setDraftDuration(String(durationMinutes))
                setEditing(false)
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {canDragOrResize ? (
        <button
          type="button"
          className="timeline-block__resize-handle"
          aria-label={`Resize ${block.title}`}
          onPointerDown={(event) => onStartResizePointer?.(block.id, event)}
          onTouchStart={(event) => onStartResizeTouch?.(block.id, event)}
        >
          ↕ Resize
        </button>
      ) : null}
    </article>
  )
}
