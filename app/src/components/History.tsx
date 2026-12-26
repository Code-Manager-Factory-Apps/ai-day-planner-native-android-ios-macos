import { useState } from 'react'
import {
  CONTRACT_VERSION,
  type DayItemV1,
  type DayRecordV1,
  type LocalDate,
  type LocalTime,
  type ScheduledBlockV1,
} from '../contracts'
import { isValidLocalDate } from '../domain/time'
import { computePlanSummary } from './PlanReport'

export interface HistoryProps {
  days: DayRecordV1[]
  activeDate?: LocalDate
  defaultDuplicateDate: LocalDate
  now?: LocalTime
  onOpenDay: (record: DayRecordV1) => void
  onDuplicateDay: (duplicated: DayRecordV1, source: DayRecordV1) => void
  onDeleteDay?: (date: LocalDate) => void
}

function defaultIdFactory(prefix: string): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${prefix}-${globalThis.crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * Returns an exact deep clone of a saved day snapshot so reopening never mutates
 * stored times, reasons, locks, completion states, reports or preferences.
 */
export function cloneDaySnapshotExact(record: DayRecordV1): DayRecordV1 {
  return {
    contractVersion: record.contractVersion,
    id: record.id,
    revision: record.revision,
    plan: {
      date: record.plan.date,
      timeZone: record.plan.timeZone,
      updatedAt: record.plan.updatedAt,
      preferences: { ...record.plan.preferences },
      items: record.plan.items.map((item) => ({ ...item })),
      blocks: record.plan.blocks.map((block) => ({ ...block })),
      unscheduled: record.plan.unscheduled.map((entry) => ({ ...entry })),
    },
  }
}

/**
 * Duplicates a saved day onto `targetDate` with fresh item and block IDs,
 * revision 1, and reset completion states (`planned`).
 */
export function duplicateDayToDate(
  source: DayRecordV1,
  targetDate: LocalDate,
  nowIso: string,
  idFactory: (prefix: string) => string = defaultIdFactory,
): DayRecordV1 {
  if (!isValidLocalDate(targetDate)) {
    throw new RangeError(`Invalid target date: ${targetDate}`)
  }

  const itemIdMap = new Map<string, string>()
  const items: DayItemV1[] = source.plan.items.map((item) => {
    const freshId = idFactory('item')
    itemIdMap.set(item.id, freshId)
    return {
      ...item,
      id: freshId,
    }
  })

  const blocks: ScheduledBlockV1[] = source.plan.blocks.map((block) => {
    const nextBlock: ScheduledBlockV1 = {
      ...block,
      id: idFactory('block'),
      status: 'planned',
    }
    if (block.itemId !== undefined) {
      nextBlock.itemId = itemIdMap.get(block.itemId) ?? idFactory('item')
    }
    return nextBlock
  })

  const unscheduled = source.plan.unscheduled.map((entry) => ({
    ...entry,
    itemId: itemIdMap.get(entry.itemId) ?? entry.itemId,
  }))

  return {
    contractVersion: CONTRACT_VERSION,
    id: targetDate,
    revision: 1,
    plan: {
      date: targetDate,
      timeZone: source.plan.timeZone,
      preferences: { ...source.plan.preferences },
      items,
      blocks,
      unscheduled,
      updatedAt: nowIso,
    },
  }
}

export function sortSavedDays(days: DayRecordV1[]): DayRecordV1[] {
  return [...days].sort((a, b) => b.plan.date.localeCompare(a.plan.date))
}

export function History({
  days,
  activeDate,
  defaultDuplicateDate,
  now = '23:59',
  onOpenDay,
  onDuplicateDay,
  onDeleteDay,
}: HistoryProps) {
  const [duplicateDates, setDuplicateDates] = useState<Record<string, LocalDate>>({})
  const [error, setError] = useState<string | null>(null)
  const orderedDays = sortSavedDays(days)

  const handleDuplicate = (record: DayRecordV1) => {
    const targetDate = duplicateDates[record.id] ?? defaultDuplicateDate
    if (!isValidLocalDate(targetDate)) {
      setError('Enter a valid YYYY-MM-DD date before duplicating a saved day.')
      return
    }
    setError(null)
    const duplicated = duplicateDayToDate(record, targetDate, new Date().toISOString())
    onDuplicateDay(duplicated, record)
  }

  return (
    <section className="history-panel" aria-label="Saved days">
      <header className="history-panel__header">
        <div>
          <h2>Saved days</h2>
          <p className="history-panel__subtitle">
            Reopen any prior day exactly as saved, or duplicate its structure into a new date.
          </p>
        </div>
      </header>

      {error ? (
        <p className="history-panel__error" role="alert">
          {error}
        </p>
      ) : null}

      {orderedDays.length === 0 ? (
        <p className="history-panel__empty">
          No saved days yet. Build or save a day plan to revisit it later.
        </p>
      ) : (
        <ul className="history-list">
          {orderedDays.map((record) => {
            const summary = computePlanSummary(record.plan, now)
            const lockedCount = record.plan.blocks.filter((block) => block.locked).length
            const targetDate = duplicateDates[record.id] ?? defaultDuplicateDate
            const isActive = activeDate === record.plan.date

            return (
              <li
                key={record.id}
                className={`history-card${isActive ? ' history-card--active' : ''}`}
              >
                <div className="history-card__top">
                  <div>
                    <strong className="history-card__date">{record.plan.date}</strong>
                    <span className="history-card__window">
                      {record.plan.preferences.dayStart}–{record.plan.preferences.dayEnd} ·{' '}
                      {record.plan.timeZone}
                    </span>
                  </div>
                  <span className="history-card__revision">Rev {record.revision}</span>
                </div>

                <dl className="history-card__metrics">
                  <div>
                    <dt>Completed</dt>
                    <dd>
                      {summary.doneCount}/{summary.totalWorkBlocks}
                    </dd>
                  </div>
                  <div>
                    <dt>Locked</dt>
                    <dd>{lockedCount}</dd>
                  </div>
                  <div>
                    <dt>Unscheduled</dt>
                    <dd>{record.plan.unscheduled.length}</dd>
                  </div>
                  <div>
                    <dt>Shortened</dt>
                    <dd>{summary.shortenedEntries.length}</dd>
                  </div>
                </dl>

                <div className="history-card__actions">
                  <button
                    type="button"
                    className="history-card__open"
                    onClick={() => onOpenDay(cloneDaySnapshotExact(record))}
                  >
                    {isActive ? 'Reload exact snapshot' : 'Reopen exact snapshot'}
                  </button>

                  <label className="history-card__date-label">
                    <span>Duplicate to</span>
                    <input
                      type="date"
                      value={targetDate}
                      onChange={(event) => {
                        const value = event.target.value
                        setDuplicateDates((prev) => ({ ...prev, [record.id]: value }))
                      }}
                    />
                  </label>

                  <button
                    type="button"
                    className="history-card__duplicate"
                    onClick={() => handleDuplicate(record)}
                  >
                    Duplicate
                  </button>

                  {onDeleteDay ? (
                    <button
                      type="button"
                      className="history-card__delete"
                      onClick={() => onDeleteDay(record.plan.date)}
                    >
                      Delete
                    </button>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
