import { describe, expect, it } from 'vitest'
import type { DayItemV1, DayPreferencesV1 } from '../contracts'
import { createSchedule } from './schedule'
import { replanRemaining } from './replan'
import { validateSchedule } from './validate'

const preferences: DayPreferencesV1 = {
  dayStart: '08:00', dayEnd: '14:00', highEnergyStart: '09:00', highEnergyEnd: '11:00',
  mealBreakMinutes: 0, breakMinutes: 10, maxDeepWorkBlocks: 2, bufferMinutes: 5, protectFirstHour: false,
}
const build = (items: DayItemV1[], overrides: Partial<DayPreferencesV1> = {}) => createSchedule({
  date: '2026-12-26', timeZone: 'Asia/Dhaka', preferences: { ...preferences, ...overrides }, items, updatedAt: '2026-12-26T08:00:00+06:00',
})

describe('deterministic day scheduling', () => {
  it('places a fixed-clock sample deterministically without conflicts and accounts for every item', () => {
    const items: DayItemV1[] = [
      { id: 'deep', title: 'Write proposal', estimateMinutes: 60, importance: 'must', kind: 'deep-focus', doToday: true, dueAt: '12:00' },
      { id: 'call-a', title: 'Call supplier', estimateMinutes: 25, importance: 'should', kind: 'call', doToday: true },
      { id: 'call-b', title: 'Call clinic', estimateMinutes: 20, importance: 'could', kind: 'call', doToday: false },
      { id: 'meeting', title: 'Team meeting', estimateMinutes: 60, importance: 'must', kind: 'light', doToday: true, fixedStart: '12:00', fixedEnd: '13:00' },
    ]
    const first = build(items); const second = build(items)
    expect(first).toEqual(second)
    expect(first.errors).toEqual([])
    expect(validateSchedule(first.plan, { requireItemAccounting: true }).valid).toBe(true)
    expect(first.plan.blocks.find((block) => block.itemId === 'meeting')).toMatchObject({ start: '12:00', end: '13:00', kind: 'appointment' })
    expect(first.plan.blocks.filter((block) => block.kind === 'buffer').length).toBeGreaterThan(0)
  })

  it('favours high energy for demanding work and groups compatible calls', () => {
    const result = build([
      { id: 'focus', title: 'Design proposal', estimateMinutes: 60, importance: 'must', kind: 'deep-focus', doToday: true },
      { id: 'call-a', title: 'Call A', estimateMinutes: 20, importance: 'should', kind: 'call', doToday: true },
      { id: 'call-b', title: 'Call B', estimateMinutes: 20, importance: 'should', kind: 'call', doToday: true },
    ])
    const focus = result.plan.blocks.find((block) => block.itemId === 'focus')!
    const calls = result.plan.blocks.filter((block) => block.itemId?.startsWith('call-')).sort((a, b) => a.start.localeCompare(b.start))
    expect(focus.start >= '09:00' && focus.start < '11:00').toBe(true)
    expect(calls).toHaveLength(2)
    expect(calls[0]!.end).toBe(calls[1]!.start)
    expect(calls[1]!.reason).toContain('compatible work')
  })

  it('orders earlier deadlines first and inserts recovery breaks after the configured deep-work limit', () => {
    const result = build([
      { id: 'later', title: 'Later deadline', estimateMinutes: 30, importance: 'must', kind: 'deep-focus', doToday: true, dueAt: '13:00' },
      { id: 'soon', title: 'Soon deadline', estimateMinutes: 30, importance: 'should', kind: 'deep-focus', doToday: false, dueAt: '10:00' },
      { id: 'third', title: 'Third focus', estimateMinutes: 30, importance: 'could', kind: 'deep-focus', doToday: false },
    ], { maxDeepWorkBlocks: 2, breakMinutes: 10, bufferMinutes: 0 })
    const orderedTasks = result.plan.blocks.filter((block) => block.itemId).sort((a, b) => a.start.localeCompare(b.start))
    expect(orderedTasks.map((block) => block.itemId)).toEqual(['soon', 'later', 'third'])
    const second = result.plan.blocks.find((block) => block.kind === 'break' && block.id.startsWith('recovery-'))
    expect(second).toBeDefined()
    expect(result.errors).toEqual([])
  })

  it('lists each omitted task when six hours of work has only three hours available', () => {
    const result = createSchedule({
      date: '2026-12-26', timeZone: 'Asia/Dhaka', preferences: { ...preferences, dayStart: '09:00', dayEnd: '12:00', highEnergyStart: '09:00', highEnergyEnd: '12:00', breakMinutes: 0, bufferMinutes: 0 },
      items: ['a', 'b', 'c'].map((id) => ({ id, title: `Task ${id}`, estimateMinutes: 120, importance: 'must', kind: 'light', doToday: true })),
      updatedAt: '2026-12-26T09:00:00+06:00',
    })
    expect(result.plan.blocks.filter((block) => block.itemId)).toHaveLength(1)
    expect(result.plan.unscheduled).toEqual([
      { itemId: 'b', estimateMinutes: 120, reason: expect.stringContaining('120 minutes are needed') },
      { itemId: 'c', estimateMinutes: 120, reason: expect.stringContaining('120 minutes are needed') },
    ])
  })

  it('reports actionable anchor conflicts', () => {
    const result = createSchedule({
      date: '2026-12-26', timeZone: 'Asia/Dhaka', preferences: { ...preferences, mealBreakMinutes: 0 }, items: [],
      anchors: [
        { id: 'one', title: 'Review', kind: 'task', start: '09:00', end: '10:00', status: 'planned', locked: true, reason: 'Pinned' },
        { id: 'two', title: 'Appointment', kind: 'appointment', start: '09:45', end: '10:30', status: 'planned', locked: false, reason: 'Fixed' },
      ], updatedAt: '2026-12-26T08:00:00+06:00',
    })
    expect(result.errors.some((issue) => issue.code === 'OVERLAP' && issue.message.includes('Review') && issue.message.includes('Appointment'))).toBe(true)
  })

  it('surfaces a meal reservation that collides with an anchor', () => {
    const result = createSchedule({
      date: '2026-12-26', timeZone: 'Asia/Dhaka', preferences: { ...preferences, dayStart: '08:00', dayEnd: '14:00', mealBreakMinutes: 45 }, items: [],
      anchors: [{ id: 'anchor', title: 'Long appointment', kind: 'appointment', start: '10:30', end: '12:00', status: 'planned', locked: false, reason: 'Fixed' }],
      updatedAt: '2026-12-26T08:00:00+06:00',
    })
    expect(result.errors.some((issue) => issue.code === 'OVERLAP' && issue.message.includes('meal') && issue.message.includes('Long appointment'))).toBe(true)
  })

  it('replans only from now and preserves done, locked and fixed intervals', () => {
    const original = build([
      { id: 'done-task', title: 'Finished', estimateMinutes: 30, importance: 'must', kind: 'light', doToday: true },
      { id: 'fixed', title: 'Appointment', estimateMinutes: 30, importance: 'must', kind: 'light', doToday: true, fixedStart: '12:00', fixedEnd: '12:30' },
      { id: 'later-task', title: 'Flexible', estimateMinutes: 45, importance: 'should', kind: 'light', doToday: true },
    ], { breakMinutes: 0, bufferMinutes: 0 }).plan
    original.blocks = [
      { id: 'task-done-task', itemId: 'done-task', title: 'Finished', kind: 'task', start: '08:00', end: '08:30', status: 'done', locked: false, reason: 'Complete' },
      { id: 'locked', title: 'Pinned work', kind: 'task', start: '09:00', end: '09:30', status: 'planned', locked: true, reason: 'Keep' },
      { ...original.blocks.find((block) => block.kind === 'appointment')! },
    ]
    const result = replanRemaining(original, { now: '10:00', updatedAt: '2026-12-26T10:00:00+06:00' })
    expect(result.plan.blocks.find((block) => block.id === 'task-done-task')?.status).toBe('done')
    expect(result.plan.blocks.find((block) => block.id === 'locked')).toMatchObject({ start: '09:00', end: '09:30', locked: true })
    expect(result.plan.blocks.find((block) => block.itemId === 'fixed')).toMatchObject({ start: '12:00', end: '12:30' })
    expect(result.plan.blocks.find((block) => block.itemId === 'later-task')!.start >= '10:00').toBe(true)
  })
})
