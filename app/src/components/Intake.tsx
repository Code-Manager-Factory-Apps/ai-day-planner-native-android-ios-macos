import { useId, useState } from 'react'
import type {
  DayItemV1,
  DayPreferencesV1,
  Importance,
  LocalTime,
  WorkKind,
} from '../contracts'
import { sampleDay } from '../domain/examples'
import type { ValidationIssue } from '../engine/validate'
import { timeToMinutes } from '../engine/validate'
import { TaskEditor } from './TaskEditor'

export interface IntakeProps {
  items: DayItemV1[]
  onItemsChange: (items: DayItemV1[]) => void
  onLoadSample: (sample: {
    date: string
    timeZone: string
    preferences: DayPreferencesV1
    items: DayItemV1[]
  }) => void
  onBuildDay: () => void
  onBumpImportance: (itemId: string) => void
  scheduleErrors?: ValidationIssue[]
  buildStatusMessage?: string | null
}

export interface BrainDumpLineError {
  lineNumber: number
  rawLine: string
  message: string
}

export interface BrainDumpParseResult {
  items: DayItemV1[]
  errors: BrainDumpLineError[]
}

export function shouldConfirmReplace(items: DayItemV1[], draftText: string): boolean {
  return items.length > 0 || draftText.trim().length > 0
}

export function sampleDayToPlanInput(): {
  date: string
  timeZone: string
  preferences: DayPreferencesV1
  items: DayItemV1[]
} {
  const pref = sampleDay.preferences
  const preferences: DayPreferencesV1 = {
    dayStart: pref.dayWindow.start,
    dayEnd: pref.dayWindow.end,
    highEnergyStart: pref.highEnergyWindow.start,
    highEnergyEnd: pref.highEnergyWindow.end,
    mealBreakMinutes: pref.mealBreakMinutes,
    breakMinutes: pref.recoveryBreakMinutes,
    maxDeepWorkBlocks: pref.maxDeepWorkBlocks,
    bufferMinutes: pref.bufferMinutes,
    protectFirstHour: pref.protectFirstHour,
  }

  const taskItems: DayItemV1[] = sampleDay.tasks.map((task) => ({
    id: task.id,
    title: task.title,
    estimateMinutes: task.estimateMinutes,
    importance: task.importance,
    kind: task.kind,
    ...(task.dueAt ? { dueAt: task.dueAt } : {}),
    doToday: task.doToday,
  }))

  const appointmentItems: DayItemV1[] = sampleDay.appointments.map((appt) => {
    const startMin = timeToMinutes(appt.window.start)
    const endMin = timeToMinutes(appt.window.end)
    const estimateMinutes =
      Number.isFinite(startMin) && Number.isFinite(endMin) && endMin > startMin
        ? endMin - startMin
        : 30
    return {
      id: appt.id,
      title: appt.title,
      estimateMinutes,
      importance: 'must',
      kind: 'call',
      doToday: true,
      fixedStart: appt.window.start,
      fixedEnd: appt.window.end,
    }
  })

  return {
    date: sampleDay.date,
    timeZone: sampleDay.timeZone,
    preferences,
    items: [...taskItems, ...appointmentItems],
  }
}

function makeUniqueId(title: string, usedIds: Set<string>): string {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28) || 'task'
  let candidate = slug
  let counter = 2
  while (usedIds.has(candidate)) {
    candidate = `${slug}-${counter}`
    counter += 1
  }
  usedIds.add(candidate)
  return candidate
}

/**
 * Parses quick multiline brain-dump entries into DayItemV1 items.
 * Supports optional inline tokens:
 * - Fixed range: 10:30-11:00 or 10:30–11:00
 * - Deadline: due 16:00 or by 16:00
 * - Duration: 45m, 45 min, 1.5h, 2h
 * - Priority: !must, #should, (could), [must]
 * - Kind: deep-focus, deep, errand, call, light
 */
export function parseBrainDumpLines(
  rawText: string,
  existingIds: Iterable<string> = [],
): BrainDumpParseResult {
  const usedIds = new Set(existingIds)
  const items: DayItemV1[] = []
  const errors: BrainDumpLineError[] = []

  const lines = rawText.split(/\r?\n/)
  lines.forEach((rawLine, idx) => {
    const lineNumber = idx + 1
    let working = rawLine.trim()
    if (!working) return

    let fixedStart: LocalTime | undefined
    let fixedEnd: LocalTime | undefined
    let dueAt: LocalTime | undefined
    let estimateMinutes: number | undefined
    let importance: Importance = 'should'
    let kind: WorkKind = 'light'
    let doToday = true

    const fixedMatch = working.match(
      /(?:^|\s)@?(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})(?=\s|$)/,
    )
    if (fixedMatch) {
      const startNorm = fixedMatch[1]!.padStart(5, '0')
      const endNorm = fixedMatch[2]!.padStart(5, '0')
      const startMin = timeToMinutes(startNorm)
      const endMin = timeToMinutes(endNorm)
      if (!Number.isFinite(startMin) || !Number.isFinite(endMin)) {
        errors.push({
          lineNumber,
          rawLine,
          message: `Line ${lineNumber}: "${fixedMatch[1]}-${fixedMatch[2]}" is not a valid 24-hour HH:MM time range.`,
        })
        return
      }
      if (endMin <= startMin) {
        errors.push({
          lineNumber,
          rawLine,
          message: `Line ${lineNumber}: fixed end time (${endNorm}) must be later than start time (${startNorm}).`,
        })
        return
      }
      fixedStart = startNorm as LocalTime
      fixedEnd = endNorm as LocalTime
      estimateMinutes = endMin - startMin
      importance = 'must'
      working = working.replace(fixedMatch[0], ' ')
    }

    const dueMatch = working.match(/(?:^|\s)(?:due|by)\s+(\d{1,2}:\d{2})(?=\s|$)/i)
    if (dueMatch) {
      const dueNorm = dueMatch[1]!.padStart(5, '0')
      if (!Number.isFinite(timeToMinutes(dueNorm))) {
        errors.push({
          lineNumber,
          rawLine,
          message: `Line ${lineNumber}: deadline "${dueMatch[1]}" must use 24-hour HH:MM format.`,
        })
        return
      }
      dueAt = dueNorm as LocalTime
      working = working.replace(dueMatch[0], ' ')
    }

    const durationMatch = working.match(
      /(?:^|\s)(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)(?=\s|$)/i,
    )
    if (durationMatch) {
      const amount = Number(durationMatch[1])
      const unit = durationMatch[2]!.toLowerCase()
      const mins = unit.startsWith('h') ? Math.round(amount * 60) : Math.round(amount)
      if (!Number.isFinite(mins) || mins < 1 || mins > 720) {
        errors.push({
          lineNumber,
          rawLine,
          message: `Line ${lineNumber}: duration "${durationMatch[0].trim()}" must be between 1 and 720 minutes.`,
        })
        return
      }
      if (estimateMinutes === undefined) {
        estimateMinutes = mins
      }
      working = working.replace(durationMatch[0], ' ')
    }

    const importanceMatch = working.match(
      /(?:^|\s)(?:[!#\[(]?)(must|should|could)(?:[\])]?)(?=\s|$)/i,
    )
    if (importanceMatch) {
      importance = importanceMatch[1]!.toLowerCase() as Importance
      working = working.replace(importanceMatch[0], ' ')
    }

    const kindMatch = working.match(
      /(?:^|\s)(?:[!#\[(]?)(deep-focus|deep focus|deep|errand|call|light)(?:[\])]?)(?=\s|$)/i,
    )
    if (kindMatch) {
      const rawKind = kindMatch[1]!.toLowerCase()
      kind =
        rawKind === 'deep' || rawKind === 'deep focus' || rawKind === 'deep-focus'
          ? 'deep-focus'
          : (rawKind as WorkKind)
      working = working.replace(kindMatch[0], ' ')
    }

    const laterMatch = working.match(/(?:^|\s)(?:later|backlog)(?=\s|$)/i)
    if (laterMatch) {
      doToday = false
      working = working.replace(laterMatch[0], ' ')
    }

    const title = working.replace(/^[\s\-–•*]+|[\s\-–]+$/g, '').replace(/\s+/g, ' ').trim()
    if (!title) {
      errors.push({
        lineNumber,
        rawLine,
        message: `Line ${lineNumber}: add a task name before the time or priority tags.`,
      })
      return
    }

    const item: DayItemV1 = {
      id: makeUniqueId(title, usedIds),
      title,
      estimateMinutes: estimateMinutes ?? 30,
      importance,
      kind,
      doToday,
      ...(dueAt ? { dueAt } : {}),
      ...(fixedStart && fixedEnd ? { fixedStart, fixedEnd } : {}),
    }
    items.push(item)
  })

  return { items, errors }
}

/**
 * Brain dump capture, task list editing, sample day loading (with overwrite guard),
 * and Build day trigger.
 */
export function Intake({
  items,
  onItemsChange,
  onLoadSample,
  onBuildDay,
  onBumpImportance,
  scheduleErrors = [],
  buildStatusMessage,
}: IntakeProps) {
  const baseId = useId()
  const [draftText, setDraftText] = useState('')
  const [parseErrors, setParseErrors] = useState<BrainDumpLineError[]>([])
  const [confirmSampleOpen, setConfirmSampleOpen] = useState(false)

  function handleAddLines() {
    const result = parseBrainDumpLines(
      draftText,
      items.map((item) => item.id),
    )
    if (result.errors.length > 0) {
      setParseErrors(result.errors)
      return
    }
    if (result.items.length === 0) {
      setParseErrors([
        {
          lineNumber: 1,
          rawLine: draftText,
          message: 'Type or paste at least one task line to add it to your list.',
        },
      ])
      return
    }
    onItemsChange([...items, ...result.items])
    setDraftText('')
    setParseErrors([])
  }

  function handleAddBlankTask() {
    const usedIds = new Set(items.map((item) => item.id))
    const newItem: DayItemV1 = {
      id: makeUniqueId('task', usedIds),
      title: 'New task',
      estimateMinutes: 30,
      importance: 'should',
      kind: 'light',
      doToday: true,
    }
    onItemsChange([...items, newItem])
  }

  function handleRequestSample() {
    if (shouldConfirmReplace(items, draftText)) {
      setConfirmSampleOpen(true)
      return
    }
    onLoadSample(sampleDayToPlanInput())
    setParseErrors([])
  }

  function handleConfirmSampleReplace() {
    onLoadSample(sampleDayToPlanInput())
    setDraftText('')
    setParseErrors([])
    setConfirmSampleOpen(false)
  }

  function handleItemChange(updated: DayItemV1) {
    onItemsChange(items.map((item) => (item.id === updated.id ? updated : item)))
  }

  function handleRemoveItem(itemId: string) {
    onItemsChange(items.filter((item) => item.id !== itemId))
  }

  return (
    <section className="intake-panel" aria-labelledby={`${baseId}-heading`}>
      <div className="section-header">
        <div>
          <h2 id={`${baseId}-heading`} className="section-title">
            Brain dump
          </h2>
          <p className="section-subtitle">
            Paste tasks one per line, or add them individually below.
          </p>
        </div>
        <div className="intake-header-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={handleRequestSample}
          >
            Load sample day
          </button>
          <button
            type="button"
            className="primary-action-button"
            onClick={onBuildDay}
          >
            Build day
          </button>
        </div>
      </div>

      {confirmSampleOpen && (
        <div
          className="confirm-banner"
          role="alertdialog"
          aria-labelledby={`${baseId}-confirm-title`}
          aria-describedby={`${baseId}-confirm-desc`}
        >
          <p id={`${baseId}-confirm-title`} className="confirm-banner__title">
            Replace current tasks with the sample day?
          </p>
          <p id={`${baseId}-confirm-desc`} className="confirm-banner__desc">
            You already have tasks or notes entered. Loading the sample will replace your current list and preferences.
          </p>
          <div className="confirm-banner__actions">
            <button
              type="button"
              className="primary-action-button"
              onClick={handleConfirmSampleReplace}
            >
              Replace with sample
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => setConfirmSampleOpen(false)}
            >
              Keep current work
            </button>
          </div>
        </div>
      )}

      <div className="brain-dump-box">
        <label className="field-label" htmlFor={`${baseId}-dump`}>
          Quick multiline capture
        </label>
        <textarea
          id={`${baseId}-dump`}
          className="dump-textarea"
          rows={4}
          value={draftText}
          placeholder={
            'Draft the client proposal 75m !must deep-focus due 16:00\nTeam stand-up 10:30-11:00\nPick up groceries 35m errand'
          }
          aria-invalid={parseErrors.length > 0}
          aria-describedby={`${baseId}-dump-hint${parseErrors.length > 0 ? ` ${baseId}-dump-errors` : ''}`}
          onChange={(event) => {
            setDraftText(event.target.value)
            if (parseErrors.length > 0) setParseErrors([])
          }}
        />
        <p id={`${baseId}-dump-hint`} className="field-hint">
          Optional tags: <code>45m</code> or <code>1.5h</code>, fixed{' '}
          <code>10:30-11:00</code>, <code>due 16:00</code>, <code>must</code>/
          <code>should</code>/<code>could</code>, <code>deep-focus</code>/
          <code>light</code>/<code>errand</code>/<code>call</code>.
        </p>

        {parseErrors.length > 0 && (
          <div
            id={`${baseId}-dump-errors`}
            className="error-banner"
            role="alert"
          >
            <p className="error-banner__title">
              Fix these lines before adding (your text was kept):
            </p>
            <ul className="error-banner__list">
              {parseErrors.map((err) => (
                <li key={`${err.lineNumber}-${err.rawLine}`}>{err.message}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="brain-dump-box__actions">
          <button
            type="button"
            className="secondary-button"
            onClick={handleAddLines}
          >
            Add lines to list
          </button>
          <button
            type="button"
            className="ghost-button"
            onClick={handleAddBlankTask}
          >
            + Add single task
          </button>
        </div>
      </div>

      {scheduleErrors.length > 0 && (
        <div className="error-banner" role="alert">
          <p className="error-banner__title">
            Could not build the day yet — your inputs were kept:
          </p>
          <ul className="error-banner__list">
            {scheduleErrors.map((issue, idx) => (
              <li key={`${issue.code}-${idx}`}>{issue.message}</li>
            ))}
          </ul>
        </div>
      )}

      {buildStatusMessage && (
        <p className="status-banner" role="status" aria-live="polite">
          {buildStatusMessage}
        </p>
      )}

      <div className="task-list-header">
        <h3 className="task-list-title">
          Tasks &amp; appointments ({items.length})
        </h3>
      </div>

      {items.length === 0 ? (
        <p className="empty-state">
          No tasks yet. Paste a few lines above, add a single task, or load the sample day to try it out.
        </p>
      ) : (
        <div className="task-list">
          {items.map((item) => (
            <TaskEditor
              key={item.id}
              item={item}
              onChange={handleItemChange}
              onRemove={handleRemoveItem}
              onBumpImportance={onBumpImportance}
            />
          ))}
        </div>
      )}
    </section>
  )
}
