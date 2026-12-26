import type { DayItemV1, DayPlanV1, LocalTime, ScheduledBlockV1 } from '../contracts'
import { timeToMinutes } from '../engine/validate'

export interface PlanReportProps {
  plan: DayPlanV1
  now: LocalTime
}

export interface ShortenedEntry {
  blockId: string
  title: string
  originalMinutes: number
  revisedMinutes: number
  shortenedMinutes: number
}

export interface PlanSummaryMetrics {
  dayWindowMinutes: number
  scheduledWorkMinutes: number
  doneCount: number
  totalWorkBlocks: number
  shortenedEntries: ShortenedEntry[]
  totalShortenedMinutes: number
  overflowMinutes: number
  overdueReviewBlocks: ScheduledBlockV1[]
}

export function computePlanSummary(plan: DayPlanV1, now: LocalTime): PlanSummaryMetrics {
  const dayWindowMinutes = Math.max(
    0,
    timeToMinutes(plan.preferences.dayEnd) - timeToMinutes(plan.preferences.dayStart),
  )
  const workBlocks = plan.blocks.filter(
    (block) => block.kind === 'task' || block.kind === 'appointment',
  )
  const scheduledWorkMinutes = workBlocks.reduce(
    (sum, block) => sum + Math.max(0, timeToMinutes(block.end) - timeToMinutes(block.start)),
    0,
  )
  const doneCount = workBlocks.filter((block) => block.status === 'done').length

  const shortenedEntries: ShortenedEntry[] = []
  for (const block of plan.blocks) {
    if (block.originalDurationMinutes === undefined) continue
    const revisedMinutes =
      block.revisedDurationMinutes ??
      Math.max(0, timeToMinutes(block.end) - timeToMinutes(block.start))
    const shortenedMinutes = block.originalDurationMinutes - revisedMinutes
    if (shortenedMinutes > 0) {
      shortenedEntries.push({
        blockId: block.id,
        title: block.title,
        originalMinutes: block.originalDurationMinutes,
        revisedMinutes,
        shortenedMinutes,
      })
    }
  }

  const totalShortenedMinutes = shortenedEntries.reduce(
    (sum, entry) => sum + entry.shortenedMinutes,
    0,
  )
  const overflowMinutes = plan.unscheduled.reduce((sum, entry) => sum + entry.estimateMinutes, 0)

  const nowMin = timeToMinutes(now)
  const overdueReviewBlocks = plan.blocks.filter((block) => {
    if (block.status === 'done') return false
    if (block.status === 'missed') return true
    if (block.kind !== 'appointment' && !block.locked) return false
    const endMin = timeToMinutes(block.end)
    return Number.isFinite(nowMin) && Number.isFinite(endMin) && endMin <= nowMin
  })

  return {
    dayWindowMinutes,
    scheduledWorkMinutes,
    doneCount,
    totalWorkBlocks: workBlocks.length,
    shortenedEntries,
    totalShortenedMinutes,
    overflowMinutes,
    overdueReviewBlocks,
  }
}

export function PlanReport({ plan, now }: PlanReportProps) {
  const summary = computePlanSummary(plan, now)
  const itemsById = new Map<string, DayItemV1>(plan.items.map((item) => [item.id, item]))

  return (
    <aside className="plan-report" aria-label="Plan honesty report">
      <div className="plan-report__header">
        <h2>Plan summary</h2>
        <span className="plan-report__window">
          {plan.preferences.dayStart}–{plan.preferences.dayEnd} ({summary.dayWindowMinutes}m)
        </span>
      </div>

      <dl className="plan-report__stats">
        <div className="plan-report__stat">
          <dt>Scheduled work</dt>
          <dd>{summary.scheduledWorkMinutes}m</dd>
        </div>
        <div className="plan-report__stat">
          <dt>Completed</dt>
          <dd>
            {summary.doneCount}/{summary.totalWorkBlocks}
          </dd>
        </div>
        <div className="plan-report__stat">
          <dt>Shortened</dt>
          <dd>{summary.totalShortenedMinutes}m</dd>
        </div>
        <div className="plan-report__stat">
          <dt>Overflow</dt>
          <dd>{summary.overflowMinutes}m</dd>
        </div>
      </dl>

      {summary.overdueReviewBlocks.length > 0 ? (
        <section className="plan-report__section" aria-label="Items needing review">
          <h3>Needs review</h3>
          <ul className="plan-report__list">
            {summary.overdueReviewBlocks.map((block) => (
              <li key={block.id} className="plan-report__item plan-report__item--warning">
                <strong>{block.title}</strong> ({block.start}–{block.end}) — Past scheduled end;
                confirm whether done or unlock to move.
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {summary.shortenedEntries.length > 0 ? (
        <section className="plan-report__section" aria-label="Shortened blocks">
          <h3>Shortened blocks</h3>
          <ul className="plan-report__list">
            {summary.shortenedEntries.map((entry) => (
              <li key={entry.blockId} className="plan-report__item">
                <strong>{entry.title}</strong>: {entry.revisedMinutes}m of {entry.originalMinutes}m
                {' '}(−{entry.shortenedMinutes}m)
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="plan-report__section" aria-label="Unscheduled overflow">
        <h3>Unscheduled ({plan.unscheduled.length})</h3>
        {plan.unscheduled.length === 0 ? (
          <p className="plan-report__empty">Everything on today’s list fits in the plan.</p>
        ) : (
          <ul className="plan-report__list">
            {plan.unscheduled.map((entry) => {
              const item = itemsById.get(entry.itemId)
              return (
                <li key={entry.itemId} className="plan-report__item">
                  <strong>{item?.title ?? entry.itemId}</strong> ({entry.estimateMinutes}m) —{' '}
                  {entry.reason}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </aside>
  )
}
