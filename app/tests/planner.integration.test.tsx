import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  CONTRACT_VERSION,
  type DayItemV1,
  type DayPreferencesV1,
  type DayRecordV1,
  type PlannerComponentActionsV1,
} from '../src/contracts'
import {
  Timeline,
  applyBumpImportance,
  applyMoveBlock,
  applyReplanRemaining,
  applyResizeBlock,
  applySetDone,
  applyToggleLock,
} from '../src/components/Timeline'
import { computePlanSummary } from '../src/components/PlanReport'
import { dayTemplates, sampleDay, snapshotFromJson, snapshotToJson } from '../src/domain/examples'
import { createSchedule } from '../src/engine/schedule'
import { timeToMinutes, validateSchedule } from '../src/engine/validate'
import { PlannerStore } from '../src/state/plannerStore'
import {
  LocalStorageAdapter,
  SharedStorageAdapter,
  type DayReplicationTransport,
} from '../src/storage'

function installMemoryLocalStorage() {
  const map = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const memoryStorage = {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key)
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value))
    },
  }
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: memoryStorage,
  })
  return () => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete (globalThis as { localStorage?: unknown }).localStorage
  }
}

const realisticPreferences: DayPreferencesV1 = {
  dayStart: '08:30',
  dayEnd: '18:00',
  highEnergyStart: '09:00',
  highEnergyEnd: '12:00',
  mealBreakMinutes: 45,
  breakMinutes: 10,
  maxDeepWorkBlocks: 2,
  bufferMinutes: 10,
  protectFirstHour: true,
}

const realisticItems: DayItemV1[] = [
  {
    id: 'task-proposal',
    title: 'Draft the client proposal',
    estimateMinutes: 60,
    importance: 'must',
    kind: 'deep-focus',
    dueAt: '16:00',
    doToday: true,
  },
  {
    id: 'task-budget',
    title: 'Review the project budget',
    estimateMinutes: 45,
    importance: 'must',
    kind: 'deep-focus',
    dueAt: '12:30',
    doToday: true,
  },
  {
    id: 'task-invoice',
    title: 'Send the supplier invoice',
    estimateMinutes: 20,
    importance: 'must',
    kind: 'light',
    dueAt: '15:00',
    doToday: true,
  },
  {
    id: 'task-call',
    title: 'Call the print shop',
    estimateMinutes: 15,
    importance: 'should',
    kind: 'call',
    dueAt: '17:00',
    doToday: true,
  },
  {
    id: 'task-groceries',
    title: 'Pick up groceries',
    estimateMinutes: 35,
    importance: 'should',
    kind: 'errand',
    doToday: true,
  },
  {
    id: 'task-receipts',
    title: 'Sort this week’s receipts',
    estimateMinutes: 25,
    importance: 'could',
    kind: 'light',
    doToday: true,
  },
  {
    id: 'task-walk',
    title: 'Take a short walk',
    estimateMinutes: 20,
    importance: 'should',
    kind: 'light',
    doToday: true,
  },
  {
    id: 'task-notes',
    title: 'Tidy meeting notes',
    estimateMinutes: 30,
    importance: 'could',
    kind: 'light',
    doToday: true,
  },
  {
    id: 'appt-standup',
    title: 'Team stand-up',
    estimateMinutes: 30,
    importance: 'must',
    kind: 'call',
    doToday: true,
    fixedStart: '10:30',
    fixedEnd: '11:00',
  },
  {
    id: 'appt-review',
    title: 'Design review',
    estimateMinutes: 60,
    importance: 'must',
    kind: 'call',
    doToday: true,
    fixedStart: '14:00',
    fixedEnd: '15:00',
  },
]

const noopActions: PlannerComponentActionsV1 = {
  onMoveBlock: () => {},
  onResizeBlock: () => {},
  onToggleLock: () => {},
  onSetDone: () => {},
  onBumpImportance: () => {},
  onReplanRemaining: () => {},
}

describe('Dayloom end-to-end planner integration', () => {
  it('schedules a realistic 8-task, 2-appointment day without overlaps and explains every block', () => {
    const result = createSchedule({
      date: '2026-12-28',
      timeZone: 'Asia/Dhaka',
      preferences: realisticPreferences,
      items: realisticItems,
      updatedAt: '2026-12-28T08:00:00+06:00',
    })

    expect(result.errors).toEqual([])
    const validation = validateSchedule(result.plan, { requireItemAccounting: true })
    expect(validation.valid).toBe(true)

    const standup = result.plan.blocks.find((b) => b.itemId === 'appt-standup')
    const review = result.plan.blocks.find((b) => b.itemId === 'appt-review')
    expect(standup).toMatchObject({ kind: 'appointment', start: '10:30', end: '11:00' })
    expect(review).toMatchObject({ kind: 'appointment', start: '14:00', end: '15:00' })

    expect(result.plan.blocks.some((b) => b.kind === 'break')).toBe(true)
    for (const block of result.plan.blocks) {
      expect(block.reason.trim().length).toBeGreaterThan(0)
      expect(timeToMinutes(block.end)).toBeGreaterThan(timeToMinutes(block.start))
    }

    const accountedIds = new Set([
      ...result.plan.blocks.flatMap((b) => (b.itemId ? [b.itemId] : [])),
      ...result.plan.unscheduled.map((u) => u.itemId),
    ])
    for (const item of realisticItems) {
      expect(accountedIds.has(item.id)).toBe(true)
    }
  })

  it('never double-books or silently drops items when workload exceeds the day window', () => {
    const overloadedItems: DayItemV1[] = [
      ...realisticItems,
      {
        id: 'task-marathon',
        title: 'Write quarterly architecture memo',
        estimateMinutes: 240,
        importance: 'could',
        kind: 'deep-focus',
        doToday: false,
      },
    ]

    const result = createSchedule({
      date: '2026-12-28',
      timeZone: 'Asia/Dhaka',
      preferences: realisticPreferences,
      items: overloadedItems,
      updatedAt: '2026-12-28T08:00:00+06:00',
    })

    const validation = validateSchedule(result.plan, { requireItemAccounting: true })
    expect(validation.valid).toBe(true)
    expect(result.plan.unscheduled.length).toBeGreaterThan(0)

    const overflowMemo = result.plan.unscheduled.find((u) => u.itemId === 'task-marathon')
    expect(overflowMemo).toBeDefined()
    expect(overflowMemo?.estimateMinutes).toBe(240)
    expect(overflowMemo?.reason.trim().length).toBeGreaterThan(0)
  })

  it('supports lock, done, bump, invalid-move guard and replanning from now onward', () => {
    const initial = createSchedule({
      date: '2026-12-28',
      timeZone: 'Asia/Dhaka',
      preferences: realisticPreferences,
      items: realisticItems,
      updatedAt: '2026-12-28T08:00:00+06:00',
    })
    expect(initial.errors).toEqual([])

    const firstTask = initial.plan.blocks.find((b) => b.kind === 'task')!
    const secondTask = initial.plan.blocks.find((b) => b.kind === 'task' && b.id !== firstTask.id)!

    // Invalid move onto fixed appointment must be rejected cleanly.
    const invalidMove = applyMoveBlock(initial.plan, firstTask.id, '10:30')
    expect(invalidMove.error).toBeDefined()
    expect(invalidMove.plan).toBe(initial.plan)

    // Resize shorter so it does not collide with the trailing buffer, then mark first done, lock second, bump a third item, and replan at 11:30.
    const resized = applyResizeBlock(initial.plan, secondTask.id, 15)
    expect(resized.error).toBeNull()

    const donePlan = applySetDone(resized.plan, firstTask.id, true)
    const lockedPlan = applyToggleLock(donePlan, secondTask.id)
    const bumpedPlan = applyBumpImportance(lockedPlan, 'task-receipts')

    const replanned = applyReplanRemaining(bumpedPlan, '11:30')
    expect(replanned.error).toBeFalsy()

    const preservedDone = replanned.plan.blocks.find((b) => b.id === firstTask.id)
    const preservedLocked = replanned.plan.blocks.find((b) => b.id === secondTask.id)
    const preservedAppt = replanned.plan.blocks.find((b) => b.itemId === 'appt-review')
    expect(preservedDone?.status).toBe('done')
    expect(preservedLocked?.locked).toBe(true)
    expect(preservedAppt).toMatchObject({ start: '14:00', end: '15:00' })
  })

  it('persists, reloads and replicates day records across Tier 1 and Tier 2 storage adapters', async () => {
    const scheduled = createSchedule({
      date: '2026-12-28',
      timeZone: 'Asia/Dhaka',
      preferences: realisticPreferences,
      items: realisticItems,
      updatedAt: '2026-12-28T08:00:00+06:00',
    })

    const record: DayRecordV1 = {
      contractVersion: CONTRACT_VERSION,
      id: '2026-12-28',
      revision: 1,
      plan: scheduled.plan,
    }

    const restoreStorage = installMemoryLocalStorage()
    try {
      const storeA = new PlannerStore(new LocalStorageAdapter<DayRecordV1>())
      expect(await storeA.save(record)).toBe(true)

      const bundle = await storeA.exportBundle()
      expect(bundle.records).toHaveLength(1)

      const storeB = new PlannerStore(new LocalStorageAdapter<DayRecordV1>())
      await storeB.load()
      const loaded = storeB.getSnapshot().days
      expect(loaded).toHaveLength(1)
      expect(loaded[0]?.id).toBe('2026-12-28')
      expect(loaded[0]?.plan.blocks.length).toBe(scheduled.plan.blocks.length)

      const pushed: string[] = []
      const transport: DayReplicationTransport<DayRecordV1> = {
        publish: async (entry) => {
          pushed.push(entry.id)
        },
        subscribe: () => () => {},
      }
      const sharedAdapter = new SharedStorageAdapter(
        new LocalStorageAdapter<DayRecordV1>(),
        transport,
      )
      sharedAdapter.selectForSharing(['2026-12-28'])
      const storeShared = new PlannerStore(sharedAdapter)
      await storeShared.importBundle(bundle, 'replace')
      expect(await storeShared.save({ ...record, revision: 2 })).toBe(true)
      await storeShared.load()
      expect(storeShared.getSnapshot().days).toHaveLength(1)
      expect(pushed).toContain('2026-12-28')

      storeA.dispose()
      storeB.dispose()
      storeShared.dispose()
    } finally {
      restoreStorage()
    }
  })

  it('validates sample day, templates, timeline HTML and Tauri offline security boundaries', () => {
    const roundTripped = snapshotFromJson(snapshotToJson(sampleDay))
    expect(roundTripped.id).toBe(sampleDay.id)
    expect(dayTemplates.map((t) => t.name)).toEqual(['Office day', 'Errand Saturday', 'Household day'])

    for (const template of dayTemplates) {
      expect(template.name.toLowerCase()).not.toContain('lorem')
      expect(template.description.toLowerCase()).not.toContain('lorem')
    }

    const scheduled = createSchedule({
      date: '2026-12-28',
      timeZone: 'Asia/Dhaka',
      preferences: realisticPreferences,
      items: realisticItems,
      updatedAt: '2026-12-28T08:00:00+06:00',
    })
    const activeBlock = scheduled.plan.blocks.find((b) => b.kind === 'task')!
    const summary = computePlanSummary(scheduled.plan, activeBlock.start)
    expect(summary.totalWorkBlocks).toBe(
      scheduled.plan.blocks.filter((b) => b.kind === 'task' || b.kind === 'appointment').length,
    )

    const html = renderToStaticMarkup(
      <Timeline plan={scheduled.plan} actions={noopActions} now={activeBlock.start} pixelsPerMinute={2} />,
    )
    expect(html).toContain('Team stand-up')
    expect(html).toContain('Design review')
    expect(html).toContain('Active now')

    const tauriConf = JSON.parse(
      readFileSync(resolve(process.cwd(), 'src-tauri/tauri.conf.json'), 'utf8'),
    ) as {
      app: { withGlobalTauri: boolean; security: { csp: string } }
      bundle: { icon: string[] }
    }
    expect(tauriConf.app.withGlobalTauri).toBe(false)
    expect(tauriConf.app.security.csp).toContain("default-src 'self'")
    expect(tauriConf.app.security.csp).toContain("object-src 'none'")
    expect(tauriConf.app.security.csp).toContain("frame-ancestors 'none'")
    expect(tauriConf.bundle.icon.length).toBeGreaterThan(0)

    const capability = JSON.parse(
      readFileSync(resolve(process.cwd(), 'src-tauri/capabilities/default.json'), 'utf8'),
    ) as { local: boolean; windows: string[]; permissions: string[] }
    expect(capability.local).toBe(true)
    expect(capability.windows).toEqual(['main'])
    expect(capability.permissions.some((p) => p.includes('shell:allow-execute'))).toBe(false)
  })
})
