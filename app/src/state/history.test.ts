import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  CONTRACT_VERSION,
  type DayPlanV1,
  type DayRecordV1,
  type TemplateRecordV1,
} from '../contracts'
import { createSchedule } from '../engine/schedule'
import { replanRemaining } from '../engine/replan'
import { LocalStorageAdapter } from '../storage/local'
import { PlannerStore } from './plannerStore'
import {
  History,
  cloneDaySnapshotExact,
  duplicateDayToDate,
  sortSavedDays,
} from '../components/History'
import {
  Templates,
  applyTemplateToDay,
  createDefaultTemplates,
  createTemplateFromDay,
  deleteTemplate,
  loadSavedTemplates,
  renameTemplate,
  saveTemplatesToStorage,
} from '../components/Templates'
import {
  ReminderService,
  type ReminderPermissionState,
  type ReminderTransport,
  type ScheduledReminder,
} from '../services/reminders'

function createMemoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    clear() {
      data.clear()
    },
    getItem(key: string) {
      return data.get(key) ?? null
    },
    key(index: number) {
      return [...data.keys()][index] ?? null
    },
    removeItem(key: string) {
      data.delete(key)
    },
    setItem(key: string, value: string) {
      data.set(key, value)
    },
  }
}

class FakeReminderTransport implements ReminderTransport {
  permission: ReminderPermissionState
  requestResult: ReminderPermissionState
  scheduled = new Map<string, ScheduledReminder>()
  cancelledHistory: string[][] = []

  constructor(
    permission: ReminderPermissionState = 'granted',
    requestResult: ReminderPermissionState = permission,
  ) {
    this.permission = permission
    this.requestResult = requestResult
  }

  async getPermission(): Promise<ReminderPermissionState> {
    return this.permission
  }

  async requestPermission(): Promise<ReminderPermissionState> {
    this.permission = this.requestResult
    return this.permission
  }

  async listScheduled(): Promise<ScheduledReminder[]> {
    return [...this.scheduled.values()].sort((a, b) => a.fireAtMs - b.fireAtMs)
  }

  async schedule(reminder: ScheduledReminder): Promise<void> {
    this.scheduled.set(reminder.id, reminder)
  }

  async cancel(ids: string[]): Promise<void> {
    this.cancelledHistory.push(ids)
    for (const id of ids) {
      this.scheduled.delete(id)
    }
  }
}

function buildDetailedRecord(): DayRecordV1 {
  return {
    contractVersion: CONTRACT_VERSION,
    id: '2026-12-25',
    revision: 4,
    plan: {
      date: '2026-12-25',
      timeZone: 'Asia/Dhaka',
      preferences: {
        dayStart: '08:00',
        dayEnd: '17:30',
        highEnergyStart: '09:00',
        highEnergyEnd: '12:00',
        mealBreakMinutes: 45,
        breakMinutes: 10,
        maxDeepWorkBlocks: 2,
        bufferMinutes: 10,
        protectFirstHour: true,
      },
      items: [
        {
          id: 'item-proposal',
          title: 'Finish client proposal',
          estimateMinutes: 90,
          importance: 'must',
          kind: 'deep-focus',
          dueAt: '13:00',
          doToday: true,
        },
        {
          id: 'item-sync',
          title: 'Team stand-up',
          estimateMinutes: 30,
          importance: 'must',
          kind: 'call',
          doToday: true,
          fixedStart: '11:00',
          fixedEnd: '11:30',
        },
        {
          id: 'item-overflow',
          title: 'Reorganize archive folders',
          estimateMinutes: 120,
          importance: 'could',
          kind: 'light',
          doToday: false,
        },
      ],
      blocks: [
        {
          id: 'block-proposal',
          itemId: 'item-proposal',
          title: 'Finish client proposal',
          kind: 'task',
          start: '09:00',
          end: '10:00',
          status: 'done',
          locked: true,
          reason: 'Must-do deep work placed in the high-energy window.',
          originalDurationMinutes: 90,
          revisedDurationMinutes: 60,
        },
        {
          id: 'block-sync',
          itemId: 'item-sync',
          title: 'Team stand-up',
          kind: 'appointment',
          start: '11:00',
          end: '11:30',
          status: 'missed',
          locked: true,
          reason: 'Kept at its fixed appointment time.',
        },
      ],
      unscheduled: [
        {
          itemId: 'item-overflow',
          estimateMinutes: 120,
          reason: 'Low-priority light work deferred when day capacity filled.',
        },
      ],
      updatedAt: '2026-12-25T18:05:00+06:00',
    },
  }
}

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: createMemoryStorage(),
  })
})

describe('saved days and history', () => {
  it('retains times, reasons, locks, completion, reports and settings across restart', async () => {
    const original = buildDetailedRecord()
    const firstStore = new PlannerStore(new LocalStorageAdapter<DayRecordV1>())
    expect(await firstStore.save(original)).toBe(true)
    firstStore.dispose()

    // Simulate app restart with a fresh adapter and store reading persisted storage.
    const restartedStore = new PlannerStore(new LocalStorageAdapter<DayRecordV1>())
    await restartedStore.load()
    const loaded = restartedStore.getSnapshot().days.find((d) => d.id === original.id)
    expect(loaded).toBeDefined()

    const reopened = cloneDaySnapshotExact(loaded!)
    expect(reopened).toEqual(original)
    expect(reopened.plan.preferences.protectFirstHour).toBe(true)
    expect(reopened.plan.blocks[0]).toMatchObject({
      start: '09:00',
      end: '10:00',
      status: 'done',
      locked: true,
      reason: 'Must-do deep work placed in the high-energy window.',
      originalDurationMinutes: 90,
      revisedDurationMinutes: 60,
    })
    expect(reopened.plan.blocks[1]?.status).toBe('missed')
    expect(reopened.plan.unscheduled).toEqual(original.plan.unscheduled)
    restartedStore.dispose()
  })

  it('duplicates a saved day with fresh IDs, target date, and reset completion without mutating source', () => {
    const source = buildDetailedRecord()
    let counter = 0
    const duplicated = duplicateDayToDate(
      source,
      '2026-12-27',
      '2026-12-27T08:00:00+06:00',
      (prefix) => `${prefix}-dup-${++counter}`,
    )

    expect(duplicated.id).toBe('2026-12-27')
    expect(duplicated.plan.date).toBe('2026-12-27')
    expect(duplicated.revision).toBe(1)
    expect(duplicated.plan.items.map((i) => i.id)).not.toEqual(source.plan.items.map((i) => i.id))
    expect(duplicated.plan.blocks.map((b) => b.id)).not.toEqual(source.plan.blocks.map((b) => b.id))
    expect(duplicated.plan.blocks.every((b) => b.status === 'planned')).toBe(true)
    expect(source.plan.blocks[0]?.status).toBe('done')
  })

  it('sorts saved days newest first and renders History markup', () => {
    const older = buildDetailedRecord()
    const newer: DayRecordV1 = {
      ...older,
      id: '2026-12-26',
      plan: { ...older.plan, date: '2026-12-26' },
    }
    const sorted = sortSavedDays([older, newer])
    expect(sorted.map((d) => d.plan.date)).toEqual(['2026-12-26', '2026-12-25'])

    const html = renderToStaticMarkup(
      createElement(History, {
        days: sorted,
        activeDate: '2026-12-26',
        defaultDuplicateDate: '2026-12-27',
        onOpenDay: () => {},
        onDuplicateDay: () => {},
        onDeleteDay: () => {},
      }),
    )
    expect(html).toContain('Saved days')
    expect(html).toContain('2026-12-26')
    expect(html).toContain('2026-12-25')
    expect(html).toContain('Reopen exact snapshot')
  })
})

describe('day templates', () => {
  it('creates, renames, applies with fresh IDs/dates and no inherited completion or sharing, and deletes templates', () => {
    const completedDay = buildDetailedRecord().plan
    let seq = 0
    const idFactory = (prefix: string) => `${prefix}-${++seq}`

    const created = createTemplateFromDay(
      completedDay,
      '  Deep Focus Friday  ',
      '2026-12-26T09:00:00+06:00',
      idFactory,
    )
    expect(created.name).toBe('Deep Focus Friday')
    expect(created.items).toHaveLength(completedDay.items.length)
    expect(created.items.map((i) => i.id)).not.toEqual(completedDay.items.map((i) => i.id))

    const renamed = renameTemplate(created, 'Client Proposal Day', '2026-12-26T09:05:00+06:00')
    expect(renamed.name).toBe('Client Proposal Day')

    const applied = applyTemplateToDay(
      renamed,
      '2026-12-29',
      'Asia/Dhaka',
      '2026-12-29T08:00:00+06:00',
      idFactory,
    )
    expect(applied.id).toBe('2026-12-29')
    expect(applied.plan.date).toBe('2026-12-29')
    expect(applied.revision).toBe(1)
    expect(applied.plan.blocks.length).toBeGreaterThan(0)
    expect(applied.plan.blocks.every((b) => b.status === 'planned')).toBe(true)

    const sourceItemIds = new Set(completedDay.items.map((i) => i.id))
    const templateItemIds = new Set(renamed.items.map((i) => i.id))
    for (const item of applied.plan.items) {
      expect(sourceItemIds.has(item.id)).toBe(false)
      expect(templateItemIds.has(item.id)).toBe(false)
    }
    expect('sharedWith' in applied).toBe(false)
    expect('roomCode' in applied.plan).toBe(false)

    const listAfterDelete = deleteTemplate([renamed], renamed.id)
    expect(listAfterDelete).toHaveLength(0)
  })

  it('persists templates locally and renders Templates markup', () => {
    const defaults = createDefaultTemplates()
    expect(defaults.map((t) => t.name)).toEqual(['Office day', 'Errand Saturday', 'Household day'])

    saveTemplatesToStorage(defaults)
    const reloaded: TemplateRecordV1[] = loadSavedTemplates()
    expect(reloaded).toHaveLength(3)

    const html = renderToStaticMarkup(
      createElement(Templates, {
        templates: reloaded,
        currentPlan: buildDetailedRecord().plan,
        targetDate: '2026-12-29',
        timeZone: 'Asia/Dhaka',
        hasExistingPlan: true,
        onApplyTemplate: () => {},
        onCreateTemplate: () => {},
        onRenameTemplate: () => {},
        onDeleteTemplate: () => {},
      }),
    )
    expect(html).toContain('Templates')
    expect(html).toContain('Office day')
    expect(html).toContain('Apply to 2026-12-29')
  })
})

describe('per-device reminders and reconciliation', () => {
  it('keeps planning usable when reminder permission is refused', async () => {
    const transport = new FakeReminderTransport('default', 'denied')
    const service = new ReminderService({
      transport,
      clock: { now: () => new Date('2026-12-26T08:00:00+06:00') },
    })

    const optInResult = await service.setOptIn(true)
    expect(optInResult.permission).toBe('denied')
    expect(optInResult.preferences.enabled).toBe(false)

    const plan = createSchedule({
      date: '2026-12-26',
      timeZone: 'Asia/Dhaka',
      preferences: buildDetailedRecord().plan.preferences,
      items: buildDetailedRecord().plan.items,
      updatedAt: '2026-12-26T08:00:00+06:00',
    }).plan

    const reconcileResult = await service.reconcile(plan, new Date('2026-12-26T08:00:00+06:00'))
    expect(reconcileResult.scheduled).toEqual([])
    expect(reconcileResult.permission).toBe('denied')

    // Planning & storage continue working normally despite refused notification permission.
    const store = new PlannerStore(new LocalStorageAdapter<DayRecordV1>())
    const saved = await store.save({
      contractVersion: CONTRACT_VERSION,
      id: plan.date,
      revision: 1,
      plan,
    })
    expect(saved).toBe(true)
    store.dispose()
  })

  it('reconciles future alerts after edits, completion, replan, time changes and resume', async () => {
    const transport = new FakeReminderTransport('granted')
    let currentNow = new Date('2026-12-26T08:00:00+06:00')
    const service = new ReminderService({
      transport,
      clock: { now: () => currentNow },
    })

    await service.setOptIn(true)
    service.updatePreferences({ leadMinutes: 5 })

    const basePlan: DayPlanV1 = createSchedule({
      date: '2026-12-26',
      timeZone: 'Asia/Dhaka',
      preferences: {
        dayStart: '08:00',
        dayEnd: '17:00',
        highEnergyStart: '09:00',
        highEnergyEnd: '12:00',
        mealBreakMinutes: 0,
        breakMinutes: 10,
        maxDeepWorkBlocks: 2,
        bufferMinutes: 0,
        protectFirstHour: false,
      },
      items: [
        {
          id: 'task-a',
          title: 'Write design brief',
          estimateMinutes: 60,
          importance: 'must',
          kind: 'deep-focus',
          doToday: true,
        },
        {
          id: 'task-b',
          title: 'Team check-in',
          estimateMinutes: 30,
          importance: 'must',
          kind: 'call',
          doToday: true,
          fixedStart: '11:00',
          fixedEnd: '11:30',
        },
        {
          id: 'task-c',
          title: 'Afternoon errands',
          estimateMinutes: 45,
          importance: 'should',
          kind: 'errand',
          doToday: true,
        },
      ],
      updatedAt: '2026-12-26T08:00:00+06:00',
    }).plan

    const initial = await service.reconcile(basePlan, currentNow)
    expect(initial.scheduled).toHaveLength(3)

    // 1. Completing task-a removes its alert.
    const taskABlock = basePlan.blocks.find((block) => block.itemId === 'task-a')!
    const afterCompletion: DayPlanV1 = {
      ...basePlan,
      blocks: basePlan.blocks.map((block) =>
        block.itemId === 'task-a' ? { ...block, status: 'done' } : block,
      ),
    }
    const afterDone = await service.reconcile(afterCompletion, currentNow)
    expect(afterDone.cancelledIds).toContain(`reminder:2026-12-26:${taskABlock.id}`)
    expect(afterDone.scheduled.some((r) => r.blockId === taskABlock.id)).toBe(false)

    // 2. Replanning at 10:50 removes obsolete/past alerts and reschedules remaining work.
    currentNow = new Date('2026-12-26T10:50:00+06:00')
    const replanned = replanRemaining(afterCompletion, {
      now: '10:50',
      updatedAt: currentNow.toISOString(),
    }).plan

    const afterReplan = await service.reconcile(replanned, currentNow)
    // Fixed 11:00 appointment with 5-minute lead fires at 10:55 (> 10:50), plus task-c.
    expect(afterReplan.scheduled.every((entry) => entry.fireAtMs > currentNow.getTime())).toBe(true)

    // 3. Time advance / resume at 11:00 makes the 10:55 alert obsolete and cancels it.
    currentNow = new Date('2026-12-26T11:00:00+06:00')
    const afterResume = await service.reconcile(replanned, currentNow)
    expect(afterResume.cancelledIds.length).toBeGreaterThan(0)
    expect(afterResume.scheduled.every((entry) => entry.fireAtMs > currentNow.getTime())).toBe(true)
  })
})
