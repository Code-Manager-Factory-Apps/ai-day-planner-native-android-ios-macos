import { useEffect, useState, useSyncExternalStore } from 'react'
import type React from 'react'
import type {
  DayItemV1,
  DayPlanV1,
  DayPreferencesV1,
  DayRecordV1,
  LocalTime,
} from './contracts'
import { CONTRACT_VERSION } from './contracts'
import { createSchedule } from './engine/schedule'
import type { ValidationIssue } from './engine/validate'
import { plannerStore } from './state/plannerStore'
import {
  Timeline,
  applyBumpImportance,
  applyMoveBlock,
  applyReplanRemaining,
  applyResizeBlock,
  applySetDone,
  applyToggleLock,
  type TimelineActions,
} from './components/Timeline'
import { Intake } from './components/Intake'
import { Preferences } from './components/Preferences'
import './styles/base.css'
import './styles/timeline.css'
import './styles/shell.css'

export type WorkspaceTab = 'capture' | 'preferences' | 'schedule'

const DEFAULT_PREFERENCES: DayPreferencesV1 = {
  dayStart: '08:30',
  dayEnd: '18:00',
  highEnergyStart: '09:00',
  highEnergyEnd: '12:00',
  mealBreakMinutes: 45,
  breakMinutes: 10,
  maxDeepWorkBlocks: 2,
  bufferMinutes: 10,
  protectFirstHour: false,
}

function getInitialDateAndZone(): { date: string; timeZone: string } {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  const date = `${year}-${month}-${day}`
  let timeZone = 'UTC'
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    timeZone = 'UTC'
  }
  return { date, timeZone }
}

export function createInitialPlan(): DayPlanV1 {
  const { date, timeZone } = getInitialDateAndZone()
  return {
    date,
    timeZone,
    preferences: { ...DEFAULT_PREFERENCES },
    items: [],
    blocks: [],
    unscheduled: [],
    updatedAt: new Date().toISOString(),
  }
}

export function App() {
  const storeState = useSyncExternalStore(
    plannerStore.subscribe,
    plannerStore.getSnapshot,
    plannerStore.getSnapshot,
  )

  const [plan, setPlan] = useState<DayPlanV1>(() => createInitialPlan())
  const [revision, setRevision] = useState<number>(1)
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('capture')
  const [scheduleErrors, setScheduleErrors] = useState<ValidationIssue[]>([])
  const [buildStatusMessage, setBuildStatusMessage] = useState<string | null>(null)
  const [timelineNotice, setTimelineNotice] = useState<string | null>(null)

  useEffect(() => {
    void plannerStore.load()
  }, [])

  useEffect(() => {
    if (storeState.days.length > 0 && plan.items.length === 0 && plan.blocks.length === 0) {
      const latest = storeState.days[0]!
      setPlan(latest.plan)
      setRevision(latest.revision)
    }
  }, [storeState.days, plan.items.length, plan.blocks.length])

  async function persistPlan(nextPlan: DayPlanV1, nextRevision: number) {
    const record: DayRecordV1 = {
      contractVersion: CONTRACT_VERSION,
      id: nextPlan.date,
      revision: nextRevision,
      plan: nextPlan,
    }
    const saved = await plannerStore.save(record)
    if (saved) {
      setRevision(nextRevision + 1)
    }
  }

  function handleItemsChange(items: DayItemV1[]) {
    setPlan((prev) => ({
      ...prev,
      items,
      updatedAt: new Date().toISOString(),
    }))
    if (scheduleErrors.length > 0) setScheduleErrors([])
  }

  function handlePreferencesChange(preferences: DayPreferencesV1) {
    setPlan((prev) => ({
      ...prev,
      preferences,
      updatedAt: new Date().toISOString(),
    }))
    if (scheduleErrors.length > 0) setScheduleErrors([])
  }

  function handleLoadSample(sample: {
    date: string
    timeZone: string
    preferences: DayPreferencesV1
    items: DayItemV1[]
  }) {
    const nextPlan: DayPlanV1 = {
      date: sample.date,
      timeZone: sample.timeZone,
      preferences: sample.preferences,
      items: sample.items,
      blocks: [],
      unscheduled: [],
      updatedAt: new Date().toISOString(),
    }
    setPlan(nextPlan)
    setScheduleErrors([])
    setTimelineNotice(null)
    setBuildStatusMessage(
      `Loaded ${sample.items.length} sample items. Review them or choose Build day.`,
    )
  }

  function handleBuildDay() {
    if (plan.items.length === 0) {
      setScheduleErrors([
        {
          code: 'MISSING_ITEM',
          message: 'Add at least one task or appointment before building your day.',
        },
      ])
      setBuildStatusMessage(null)
      return
    }

    const updatedAt = new Date().toISOString()
    const result = createSchedule({
      date: plan.date,
      timeZone: plan.timeZone,
      preferences: plan.preferences,
      items: plan.items,
      updatedAt,
    })

    if (result.errors.length > 0) {
      setScheduleErrors(result.errors)
      setBuildStatusMessage(null)
      return
    }

    setPlan(result.plan)
    setScheduleErrors([])
    setTimelineNotice(null)
    const overflowCount = result.plan.unscheduled.length
    setBuildStatusMessage(
      overflowCount > 0
        ? `Built ${result.plan.blocks.length} blocks. ${overflowCount} item${overflowCount === 1 ? '' : 's'} did not fit.`
        : `Built ${result.plan.blocks.length} blocks with all tasks scheduled.`,
    )

    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 899px)').matches
    ) {
      setActiveTab('schedule')
    }

    void persistPlan(result.plan, revision)
  }

  function handleBumpImportance(itemId: string) {
    setPlan((prev) => {
      const next = {
        ...applyBumpImportance(prev, itemId),
        updatedAt: new Date().toISOString(),
      }
      return next
    })
  }

  const timelineActions: TimelineActions = {
    onMoveBlock(blockId: string, start: LocalTime) {
      const result = applyMoveBlock(plan, blockId, start)
      if (result.error) {
        setTimelineNotice(result.error)
        return
      }
      setTimelineNotice(null)
      const next = { ...result.plan, updatedAt: new Date().toISOString() }
      setPlan(next)
      void persistPlan(next, revision)
    },
    onResizeBlock(blockId: string, durationMinutes: number) {
      const result = applyResizeBlock(plan, blockId, durationMinutes)
      if (result.error) {
        setTimelineNotice(result.error)
        return
      }
      setTimelineNotice(null)
      const next = { ...result.plan, updatedAt: new Date().toISOString() }
      setPlan(next)
      void persistPlan(next, revision)
    },
    onToggleLock(blockId: string) {
      const next = {
        ...applyToggleLock(plan, blockId),
        updatedAt: new Date().toISOString(),
      }
      setPlan(next)
      void persistPlan(next, revision)
    },
    onSetDone(blockId: string, done: boolean) {
      const next = {
        ...applySetDone(plan, blockId, done),
        updatedAt: new Date().toISOString(),
      }
      setPlan(next)
      void persistPlan(next, revision)
    },
    onBumpImportance(itemId: string) {
      const next = {
        ...applyBumpImportance(plan, itemId),
        updatedAt: new Date().toISOString(),
      }
      setPlan(next)
      void persistPlan(next, revision)
    },
    onReplanRemaining(now: LocalTime) {
      const result = applyReplanRemaining(plan, now)
      if (result.errors.length > 0) {
        setTimelineNotice(result.errors.join(' '))
        return
      }
      setTimelineNotice(null)
      const next = { ...result.plan, updatedAt: new Date().toISOString() }
      setPlan(next)
      void persistPlan(next, revision)
    },
    onRebalanceLate(now: LocalTime, remainingMinutes: Record<string, number>) {
      const result = applyReplanRemaining(plan, now, remainingMinutes)
      if (result.errors.length > 0) {
        setTimelineNotice(result.errors.join(' '))
        return
      }
      setTimelineNotice(null)
      const next = { ...result.plan, updatedAt: new Date().toISOString() }
      setPlan(next)
      void persistPlan(next, revision)
    },
  }

  function handleTabKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    tabs: WorkspaceTab[],
    current: WorkspaceTab,
  ) {
    const idx = tabs.indexOf(current)
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      setActiveTab(tabs[(idx + 1) % tabs.length]!)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      setActiveTab(tabs[(idx - 1 + tabs.length) % tabs.length]!)
    }
  }

  const leftPaneTab: 'capture' | 'preferences' =
    activeTab === 'preferences' ? 'preferences' : 'capture'

  return (
    <div className="planner-shell">
      <header className="planner-topbar">
        <div className="planner-topbar__brand">
          <a className="wordmark" href="#planner-main" aria-label="Dayloom home">
            dayloom
          </a>
          <span className="offline-status">
            <span aria-hidden="true" /> Ready offline
          </span>
        </div>
        <div className="planner-topbar__meta">
          <span className="date-pill">{plan.date}</span>
          <span className="summary-pill">
            {plan.items.length} task{plan.items.length === 1 ? '' : 's'} ·{' '}
            {plan.blocks.length} block{plan.blocks.length === 1 ? '' : 's'}
          </span>
        </div>
      </header>

      {storeState.error && (
        <div className="error-banner planner-global-error" role="alert">
          <span>{storeState.error.message}</span>
          <button
            type="button"
            className="secondary-button"
            onClick={() => void plannerStore.retry()}
          >
            Retry
          </button>
        </div>
      )}

      <nav
        className="mobile-nav"
        aria-label="Planner sections"
        role="tablist"
      >
        {(
          [
            { id: 'capture', label: `Capture (${plan.items.length})` },
            { id: 'preferences', label: 'Preferences' },
            { id: 'schedule', label: `Schedule (${plan.blocks.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            id={`mobile-tab-${tab.id}`}
            type="button"
            role="tab"
            className={`mobile-nav__tab ${activeTab === tab.id ? 'is-active' : ''}`}
            aria-selected={activeTab === tab.id}
            aria-controls={`panel-${tab.id}`}
            onClick={() => setActiveTab(tab.id)}
            onKeyDown={(event) =>
              handleTabKeyDown(event, ['capture', 'preferences', 'schedule'], tab.id)
            }
          >
            {tab.label}
          </button>
        ))}
      </nav>

      <main id="planner-main" className="planner-workspace">
        <div
          className={`planner-left-pane ${activeTab === 'schedule' ? 'is-mobile-hidden' : ''}`}
        >
          <div className="desktop-subtabs" role="tablist" aria-label="Planning inputs">
            <button
              type="button"
              role="tab"
              className={`desktop-subtab ${leftPaneTab === 'capture' ? 'is-active' : ''}`}
              aria-selected={leftPaneTab === 'capture'}
              aria-controls="panel-capture"
              onClick={() => setActiveTab('capture')}
              onKeyDown={(event) =>
                handleTabKeyDown(event, ['capture', 'preferences'], 'capture')
              }
            >
              Brain dump &amp; tasks
            </button>
            <button
              type="button"
              role="tab"
              className={`desktop-subtab ${leftPaneTab === 'preferences' ? 'is-active' : ''}`}
              aria-selected={leftPaneTab === 'preferences'}
              aria-controls="panel-preferences"
              onClick={() => setActiveTab('preferences')}
              onKeyDown={(event) =>
                handleTabKeyDown(event, ['capture', 'preferences'], 'preferences')
              }
            >
              Day preferences
            </button>
          </div>

          <div
            id="panel-capture"
            role="tabpanel"
            aria-labelledby="mobile-tab-capture"
            className={leftPaneTab === 'capture' ? 'pane-visible' : 'pane-hidden'}
          >
            <Intake
              items={plan.items}
              onItemsChange={handleItemsChange}
              onLoadSample={handleLoadSample}
              onBuildDay={handleBuildDay}
              onBumpImportance={handleBumpImportance}
              scheduleErrors={scheduleErrors}
              buildStatusMessage={buildStatusMessage}
            />
          </div>

          <div
            id="panel-preferences"
            role="tabpanel"
            aria-labelledby="mobile-tab-preferences"
            className={leftPaneTab === 'preferences' ? 'pane-visible' : 'pane-hidden'}
          >
            <Preferences
              preferences={plan.preferences}
              onChange={handlePreferencesChange}
            />
          </div>
        </div>

        <section
          id="panel-schedule"
          role="tabpanel"
          aria-labelledby="mobile-tab-schedule"
          aria-label="Day schedule"
          className={`planner-right-pane ${activeTab !== 'schedule' ? 'is-mobile-hidden' : ''}`}
        >
          {timelineNotice && (
            <div className="error-banner" role="alert">
              {timelineNotice}
            </div>
          )}

          {plan.blocks.length === 0 ? (
            <div className="schedule-empty-card">
              <h2>Your schedule will appear here</h2>
              <p>
                Add tasks in Brain dump or load the sample day, adjust your day window and breaks in Preferences, then select <strong>Build day</strong>.
              </p>
              <button
                type="button"
                className="primary-action-button"
                onClick={handleBuildDay}
              >
                Build day
              </button>
            </div>
          ) : (
            <Timeline plan={plan} actions={timelineActions} showReport />
          )}
        </section>
      </main>
    </div>
  )
}

export default App
