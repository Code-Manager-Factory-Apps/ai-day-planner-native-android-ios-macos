import { useEffect, useId, useState } from 'react'
import type { DayItemV1, Importance, LocalTime, WorkKind } from '../contracts'
import { timeToMinutes } from '../engine/validate'

export interface TaskEditorProps {
  item: DayItemV1
  onChange: (updated: DayItemV1) => void
  onRemove: (itemId: string) => void
  onBumpImportance: (itemId: string) => void
}

export interface TaskFieldErrors {
  title?: string
  estimateMinutes?: string
  dueAt?: string
  fixedTime?: string
}

const IMPORTANCE_LABELS: Record<Importance, string> = {
  must: 'Must',
  should: 'Should',
  could: 'Could',
}

const KIND_LABELS: Record<WorkKind, string> = {
  'deep-focus': 'Deep focus',
  light: 'Light',
  errand: 'Errand',
  call: 'Call',
}

const NEXT_IMPORTANCE: Record<Importance, Importance> = {
  could: 'should',
  should: 'must',
  must: 'must',
}

export function validateTaskDraft(draft: {
  title: string
  estimateRaw: string
  dueAt: string
  hasFixedTime: boolean
  fixedStart: string
  fixedEnd: string
}): { valid: boolean; errors: TaskFieldErrors; estimateMinutes?: number } {
  const errors: TaskFieldErrors = {}

  if (!draft.title.trim()) {
    errors.title = 'Enter a task name so it can appear on your schedule.'
  }

  const parsedEstimate = Number(draft.estimateRaw.trim())
  if (
    !draft.estimateRaw.trim() ||
    !Number.isFinite(parsedEstimate) ||
    !Number.isInteger(parsedEstimate) ||
    parsedEstimate < 1 ||
    parsedEstimate > 720
  ) {
    errors.estimateMinutes = 'Enter a whole number of minutes between 1 and 720.'
  }

  if (draft.dueAt.trim()) {
    const dueMin = timeToMinutes(draft.dueAt.trim())
    if (!Number.isFinite(dueMin)) {
      errors.dueAt = 'Use 24-hour HH:MM format for the deadline (for example, 16:00).'
    }
  }

  if (draft.hasFixedTime) {
    const startMin = timeToMinutes(draft.fixedStart.trim())
    const endMin = timeToMinutes(draft.fixedEnd.trim())
    if (!draft.fixedStart.trim() || !draft.fixedEnd.trim()) {
      errors.fixedTime = 'Enter both a fixed start and end time.'
    } else if (!Number.isFinite(startMin) || !Number.isFinite(endMin)) {
      errors.fixedTime = 'Use 24-hour HH:MM format for fixed times (for example, 10:30).'
    } else if (endMin <= startMin) {
      errors.fixedTime = 'Fixed end time must be later than the fixed start time.'
    }
  }

  const valid = Object.keys(errors).length === 0
  return {
    valid,
    errors,
    ...(valid ? { estimateMinutes: parsedEstimate } : {}),
  }
}

/**
 * Editable row/card for a single task or fixed appointment.
 * Retains invalid user input locally and explains corrections inline.
 */
export function TaskEditor({
  item,
  onChange,
  onRemove,
  onBumpImportance,
}: TaskEditorProps) {
  const baseId = useId()
  const [titleDraft, setTitleDraft] = useState(item.title)
  const [estimateDraft, setEstimateDraft] = useState(String(item.estimateMinutes))
  const [dueAtDraft, setDueAtDraft] = useState<string>(item.dueAt ?? '')
  const [hasFixedTime, setHasFixedTime] = useState(
    Boolean(item.fixedStart && item.fixedEnd),
  )
  const [fixedStartDraft, setFixedStartDraft] = useState<string>(item.fixedStart ?? '')
  const [fixedEndDraft, setFixedEndDraft] = useState<string>(item.fixedEnd ?? '')

  useEffect(() => {
    setTitleDraft(item.title)
    setEstimateDraft(String(item.estimateMinutes))
    setDueAtDraft(item.dueAt ?? '')
    const isFixed = Boolean(item.fixedStart && item.fixedEnd)
    setHasFixedTime(isFixed)
    setFixedStartDraft(item.fixedStart ?? '')
    setFixedEndDraft(item.fixedEnd ?? '')
  }, [
    item.id,
    item.title,
    item.estimateMinutes,
    item.dueAt,
    item.fixedStart,
    item.fixedEnd,
  ])

  const validation = validateTaskDraft({
    title: titleDraft,
    estimateRaw: estimateDraft,
    dueAt: dueAtDraft,
    hasFixedTime,
    fixedStart: fixedStartDraft,
    fixedEnd: fixedEndDraft,
  })

  function commitIfValid(next: {
    title?: string
    estimateRaw?: string
    dueAt?: string
    hasFixedTime?: boolean
    fixedStart?: string
    fixedEnd?: string
    importance?: Importance
    kind?: WorkKind
    doToday?: boolean
  }) {
    const merged = {
      title: next.title ?? titleDraft,
      estimateRaw: next.estimateRaw ?? estimateDraft,
      dueAt: next.dueAt ?? dueAtDraft,
      hasFixedTime: next.hasFixedTime ?? hasFixedTime,
      fixedStart: next.fixedStart ?? fixedStartDraft,
      fixedEnd: next.fixedEnd ?? fixedEndDraft,
    }
    const check = validateTaskDraft(merged)
    if (!check.valid || check.estimateMinutes === undefined) return

    const trimmedDue = merged.dueAt.trim() as LocalTime
    const updated: DayItemV1 = {
      ...item,
      title: merged.title.trim(),
      estimateMinutes: check.estimateMinutes,
      importance: next.importance ?? item.importance,
      kind: next.kind ?? item.kind,
      doToday: next.doToday ?? item.doToday,
      ...(trimmedDue ? { dueAt: trimmedDue } : {}),
      ...(merged.hasFixedTime
        ? {
            fixedStart: merged.fixedStart.trim() as LocalTime,
            fixedEnd: merged.fixedEnd.trim() as LocalTime,
          }
        : {}),
    }
    if (!trimmedDue) delete updated.dueAt
    if (!merged.hasFixedTime) {
      delete updated.fixedStart
      delete updated.fixedEnd
    }
    onChange(updated)
  }

  const canBump = item.importance !== 'must'
  const nextImportance = NEXT_IMPORTANCE[item.importance]

  return (
    <article
      className={`task-card ${!validation.valid ? 'task-card--invalid' : ''}`}
      aria-label={`Task: ${item.title || 'Untitled task'}`}
    >
      <div className="task-card__top">
        <div className="field-group field-group--grow">
          <label className="field-label" htmlFor={`${baseId}-title`}>
            Task name
          </label>
          <input
            id={`${baseId}-title`}
            type="text"
            className="text-input"
            value={titleDraft}
            aria-invalid={Boolean(validation.errors.title)}
            aria-describedby={validation.errors.title ? `${baseId}-title-err` : undefined}
            onChange={(event) => {
              const value = event.target.value
              setTitleDraft(value)
              commitIfValid({ title: value })
            }}
          />
          {validation.errors.title && (
            <p id={`${baseId}-title-err`} className="field-error" role="alert">
              {validation.errors.title}
            </p>
          )}
        </div>

        <div className="task-card__actions">
          <button
            type="button"
            className="ghost-button"
            disabled={!canBump}
            aria-label={
              canBump
                ? `Bump priority for ${item.title} to ${IMPORTANCE_LABELS[nextImportance]}`
                : `${item.title} is already Must priority`
            }
            onClick={() => onBumpImportance(item.id)}
          >
            {canBump ? `Bump to ${IMPORTANCE_LABELS[nextImportance]}` : 'Top priority'}
          </button>
          <button
            type="button"
            className="ghost-button ghost-button--danger"
            aria-label={`Remove ${item.title || 'task'}`}
            onClick={() => onRemove(item.id)}
          >
            Remove
          </button>
        </div>
      </div>

      <div className="task-card__grid">
        <div className="field-group">
          <label className="field-label" htmlFor={`${baseId}-estimate`}>
            Minutes
          </label>
          <input
            id={`${baseId}-estimate`}
            type="number"
            inputMode="numeric"
            min={1}
            max={720}
            step={5}
            className="text-input"
            value={estimateDraft}
            aria-invalid={Boolean(validation.errors.estimateMinutes)}
            aria-describedby={
              validation.errors.estimateMinutes ? `${baseId}-estimate-err` : undefined
            }
            onChange={(event) => {
              const value = event.target.value
              setEstimateDraft(value)
              commitIfValid({ estimateRaw: value })
            }}
          />
          {validation.errors.estimateMinutes && (
            <p id={`${baseId}-estimate-err`} className="field-error" role="alert">
              {validation.errors.estimateMinutes}
            </p>
          )}
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor={`${baseId}-importance`}>
            Priority
          </label>
          <select
            id={`${baseId}-importance`}
            className="select-input"
            value={item.importance}
            onChange={(event) => {
              const importance = event.target.value as Importance
              commitIfValid({ importance })
            }}
          >
            {(['must', 'should', 'could'] as Importance[]).map((level) => (
              <option key={level} value={level}>
                {IMPORTANCE_LABELS[level]}
              </option>
            ))}
          </select>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor={`${baseId}-kind`}>
            Type
          </label>
          <select
            id={`${baseId}-kind`}
            className="select-input"
            value={item.kind}
            onChange={(event) => {
              const kind = event.target.value as WorkKind
              commitIfValid({ kind })
            }}
          >
            {(['deep-focus', 'light', 'errand', 'call'] as WorkKind[]).map((kind) => (
              <option key={kind} value={kind}>
                {KIND_LABELS[kind]}
              </option>
            ))}
          </select>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor={`${baseId}-due`}>
            Deadline (optional)
          </label>
          <div className="inline-input-row">
            <input
              id={`${baseId}-due`}
              type="time"
              className="text-input"
              value={dueAtDraft}
              aria-invalid={Boolean(validation.errors.dueAt)}
              aria-describedby={validation.errors.dueAt ? `${baseId}-due-err` : undefined}
              onChange={(event) => {
                const value = event.target.value
                setDueAtDraft(value)
                commitIfValid({ dueAt: value })
              }}
            />
            {dueAtDraft && (
              <button
                type="button"
                className="ghost-button ghost-button--compact"
                aria-label={`Clear deadline for ${item.title}`}
                onClick={() => {
                  setDueAtDraft('')
                  commitIfValid({ dueAt: '' })
                }}
              >
                Clear
              </button>
            )}
          </div>
          {validation.errors.dueAt && (
            <p id={`${baseId}-due-err`} className="field-error" role="alert">
              {validation.errors.dueAt}
            </p>
          )}
        </div>
      </div>

      <div className="task-card__toggles">
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={item.doToday}
            onChange={(event) => commitIfValid({ doToday: event.target.checked })}
          />
          <span>Do today</span>
        </label>

        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={hasFixedTime}
            onChange={(event) => {
              const checked = event.target.checked
              setHasFixedTime(checked)
              if (!checked) {
                setFixedStartDraft('')
                setFixedEndDraft('')
                commitIfValid({ hasFixedTime: false, fixedStart: '', fixedEnd: '' })
              } else {
                const defaultStart = fixedStartDraft || '10:00'
                const defaultEnd = fixedEndDraft || '10:30'
                setFixedStartDraft(defaultStart)
                setFixedEndDraft(defaultEnd)
                commitIfValid({
                  hasFixedTime: true,
                  fixedStart: defaultStart,
                  fixedEnd: defaultEnd,
                })
              }
            }}
          />
          <span>Fixed appointment time</span>
        </label>
      </div>

      {hasFixedTime && (
        <div className="task-card__fixed-row">
          <div className="field-group">
            <label className="field-label" htmlFor={`${baseId}-fixed-start`}>
              Fixed start
            </label>
            <input
              id={`${baseId}-fixed-start`}
              type="time"
              className="text-input"
              value={fixedStartDraft}
              aria-invalid={Boolean(validation.errors.fixedTime)}
              aria-describedby={
                validation.errors.fixedTime ? `${baseId}-fixed-err` : undefined
              }
              onChange={(event) => {
                const value = event.target.value
                setFixedStartDraft(value)
                commitIfValid({ fixedStart: value })
              }}
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor={`${baseId}-fixed-end`}>
              Fixed end
            </label>
            <input
              id={`${baseId}-fixed-end`}
              type="time"
              className="text-input"
              value={fixedEndDraft}
              aria-invalid={Boolean(validation.errors.fixedTime)}
              aria-describedby={
                validation.errors.fixedTime ? `${baseId}-fixed-err` : undefined
              }
              onChange={(event) => {
                const value = event.target.value
                setFixedEndDraft(value)
                commitIfValid({ fixedEnd: value })
              }}
            />
          </div>

          {validation.errors.fixedTime && (
            <p id={`${baseId}-fixed-err`} className="field-error" role="alert">
              {validation.errors.fixedTime}
            </p>
          )}
        </div>
      )}
    </article>
  )
}
