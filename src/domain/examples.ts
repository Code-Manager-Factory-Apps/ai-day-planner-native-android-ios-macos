import { DAY_SCHEMA_VERSION, type DaySnapshot, type DayTemplate } from './types'

const date = '2026-12-28'
const zone = 'Asia/Dhaka'

export const sampleDay: DaySnapshot = {
  schemaVersion: DAY_SCHEMA_VERSION,
  id: 'day-2026-12-28',
  date,
  timeZone: zone,
  revision: 1,
  preferences: {
    dayWindow: { date, start: '08:30', end: '18:00', timeZone: zone },
    highEnergyWindow: { start: '09:00', end: '12:00' },
    mealBreakMinutes: 45,
    recoveryBreakMinutes: 10,
    maxDeepWorkBlocks: 2,
    bufferMinutes: 10,
    protectFirstHour: false,
  },
  tasks: [
    { id: 'task-proposal', title: 'Draft the client proposal', estimateMinutes: 75, importance: 'must', kind: 'deep-focus', dueAt: '16:00', doToday: true },
    { id: 'task-budget', title: 'Review the project budget', estimateMinutes: 45, importance: 'must', kind: 'deep-focus', dueAt: '12:00', doToday: true },
    { id: 'task-invoice', title: 'Send the supplier invoice', estimateMinutes: 20, importance: 'must', kind: 'light', dueAt: '15:00', doToday: true },
    { id: 'task-call', title: 'Call the print shop', estimateMinutes: 15, importance: 'should', kind: 'call', dueAt: '17:00', doToday: true },
    { id: 'task-groceries', title: 'Pick up groceries', estimateMinutes: 35, importance: 'should', kind: 'errand', doToday: true },
    { id: 'task-receipts', title: 'Sort this week’s receipts', estimateMinutes: 25, importance: 'could', kind: 'light', doToday: true },
    { id: 'task-walk', title: 'Take a short walk', estimateMinutes: 20, importance: 'should', kind: 'light', doToday: true },
    { id: 'task-notes', title: 'Tidy meeting notes', estimateMinutes: 30, importance: 'could', kind: 'light', doToday: true },
  ],
  appointments: [
    { id: 'appointment-standup', title: 'Team stand-up', window: { date, start: '10:30', end: '11:00', timeZone: zone }, reason: 'Fixed team appointment.' },
    { id: 'appointment-review', title: 'Design review', window: { date, start: '14:00', end: '15:00', timeZone: zone }, reason: 'Fixed review with the project team.' },
  ],
  placements: [
    { id: 'place-budget', taskId: 'task-budget', title: 'Review the project budget', kind: 'task', window: { date, start: '08:45', end: '09:30', timeZone: zone }, status: 'planned', locked: false, reason: 'Must-do deep work is placed in the high-energy window before its noon deadline.', originalMinutes: 45, plannedMinutes: 45 },
    { id: 'place-proposal', taskId: 'task-proposal', title: 'Draft the client proposal', kind: 'task', window: { date, start: '09:40', end: '10:30', timeZone: zone }, status: 'planned', locked: false, reason: 'Focused proposal work uses the morning energy window; continue after the fixed stand-up.', originalMinutes: 75, plannedMinutes: 50 },
    { id: 'place-standup', appointmentId: 'appointment-standup', title: 'Team stand-up', kind: 'appointment', window: { date, start: '10:30', end: '11:00', timeZone: zone }, status: 'planned', locked: true, reason: 'Kept at its fixed appointment time.' },
    { id: 'place-break', title: 'Short reset', kind: 'break', window: { date, start: '11:00', end: '11:10', timeZone: zone }, status: 'planned', locked: false, reason: 'Recovery follows two demanding work blocks.' },
    { id: 'place-proposal-2', taskId: 'task-proposal', title: 'Draft the client proposal', kind: 'task', window: { date, start: '11:10', end: '11:35', timeZone: zone }, status: 'planned', locked: false, reason: 'Completes the proposal estimate before the afternoon review.', originalMinutes: 75, plannedMinutes: 25 },
    { id: 'place-lunch', title: 'Lunch break', kind: 'break', window: { date, start: '12:00', end: '12:45', timeZone: zone }, status: 'planned', locked: false, reason: 'Protected meal break.' },
    { id: 'place-invoice', taskId: 'task-invoice', title: 'Send the supplier invoice', kind: 'task', window: { date, start: '12:45', end: '13:05', timeZone: zone }, status: 'planned', locked: false, reason: 'Short must-do item is before its 15:00 deadline.', originalMinutes: 20, plannedMinutes: 20 },
    { id: 'place-groceries', taskId: 'task-groceries', title: 'Pick up groceries', kind: 'task', window: { date, start: '13:15', end: '13:50', timeZone: zone }, status: 'planned', locked: false, reason: 'The errand is grouped into the early afternoon with a buffer before the review.', originalMinutes: 35, plannedMinutes: 35 },
    { id: 'place-review', appointmentId: 'appointment-review', title: 'Design review', kind: 'appointment', window: { date, start: '14:00', end: '15:00', timeZone: zone }, status: 'planned', locked: true, reason: 'Kept at its fixed appointment time.' },
    { id: 'place-call', taskId: 'task-call', title: 'Call the print shop', kind: 'task', window: { date, start: '15:10', end: '15:25', timeZone: zone }, status: 'planned', locked: false, reason: 'A call follows the review and meets its 17:00 deadline.', originalMinutes: 15, plannedMinutes: 15 },
    { id: 'place-receipts', taskId: 'task-receipts', title: 'Sort this week’s receipts', kind: 'task', window: { date, start: '15:35', end: '16:00', timeZone: zone }, status: 'planned', locked: false, reason: 'Light administration fits after the fixed review.', originalMinutes: 25, plannedMinutes: 25 },
    { id: 'place-walk', taskId: 'task-walk', title: 'Take a short walk', kind: 'task', window: { date, start: '16:10', end: '16:30', timeZone: zone }, status: 'planned', locked: false, reason: 'A light movement break refreshes the late afternoon.', originalMinutes: 20, plannedMinutes: 20 },
    { id: 'place-notes', taskId: 'task-notes', title: 'Tidy meeting notes', kind: 'task', window: { date, start: '16:40', end: '17:10', timeZone: zone }, status: 'planned', locked: false, reason: 'Low intensity work closes the day after the deadlines.', originalMinutes: 30, plannedMinutes: 30 },
  ],
  overflow: [],
  createdAt: '2026-12-28T08:30:00+06:00',
  updatedAt: '2026-12-28T08:30:00+06:00',
}

const templatePreferences = {
  highEnergyWindow: { start: '09:00', end: '12:00' },
  mealBreakMinutes: 45,
  recoveryBreakMinutes: 10,
  maxDeepWorkBlocks: 2,
  bufferMinutes: 10,
  protectFirstHour: false,
}

export const dayTemplates: DayTemplate[] = [
  {
    schemaVersion: DAY_SCHEMA_VERSION, id: 'template-office', name: 'Office day', description: 'Focused work, a meeting window and short admin tasks.', revision: 1,
    preferences: { ...templatePreferences, dayWindow: { start: '08:30', end: '17:30', timeZone: zone } },
    tasks: [
      { id: 'office-focus', title: 'Focus project work', estimateMinutes: 90, importance: 'must', kind: 'deep-focus', doToday: true },
      { id: 'office-admin', title: 'Clear essential admin', estimateMinutes: 30, importance: 'should', kind: 'light', doToday: true },
      { id: 'office-calls', title: 'Return work calls', estimateMinutes: 25, importance: 'should', kind: 'call', doToday: true },
    ], appointments: [], updatedAt: '2026-12-26T08:00:00+06:00',
  },
  {
    schemaVersion: DAY_SCHEMA_VERSION, id: 'template-errand', name: 'Errand Saturday', description: 'A practical route with grouped errands and a relaxed pace.', revision: 1,
    preferences: { ...templatePreferences, dayWindow: { start: '09:00', end: '16:00', timeZone: zone }, highEnergyWindow: { start: '10:00', end: '12:00' } },
    tasks: [
      { id: 'errand-market', title: 'Visit the market', estimateMinutes: 45, importance: 'must', kind: 'errand', doToday: true },
      { id: 'errand-pharmacy', title: 'Stop by the pharmacy', estimateMinutes: 20, importance: 'should', kind: 'errand', doToday: true },
      { id: 'errand-pickup', title: 'Collect the parcel', estimateMinutes: 20, importance: 'should', kind: 'errand', doToday: true },
    ], appointments: [], updatedAt: '2026-12-26T08:00:00+06:00',
  },
  {
    schemaVersion: DAY_SCHEMA_VERSION, id: 'template-household', name: 'Household day', description: 'Shared chores, a meal and time for a quick household check-in.', revision: 1,
    preferences: { ...templatePreferences, dayWindow: { start: '09:00', end: '17:00', timeZone: zone } },
    tasks: [
      { id: 'home-laundry', title: 'Run and fold laundry', estimateMinutes: 45, importance: 'should', kind: 'light', doToday: true },
      { id: 'home-kitchen', title: 'Reset the kitchen', estimateMinutes: 35, importance: 'must', kind: 'light', doToday: true },
      { id: 'home-supplies', title: 'Buy shared supplies', estimateMinutes: 30, importance: 'should', kind: 'errand', doToday: true },
      { id: 'home-checkin', title: 'Household check-in call', estimateMinutes: 20, importance: 'could', kind: 'call', doToday: true },
    ], appointments: [], updatedAt: '2026-12-26T08:00:00+06:00',
  },
]

/** JSON persistence boundary: parsing rejects unsupported or malformed snapshot headers. */
export function snapshotToJson(snapshot: DaySnapshot): string {
  assertSnapshotHeader(snapshot)
  return JSON.stringify(snapshot)
}

export function snapshotFromJson(json: string): DaySnapshot {
  const parsed: unknown = JSON.parse(json)
  assertSnapshotHeader(parsed)
  return parsed
}

function assertSnapshotHeader(value: unknown): asserts value is DaySnapshot {
  if (!value || typeof value !== 'object') throw new TypeError('Day snapshot must be an object')
  const record = value as Partial<DaySnapshot>
  if (record.schemaVersion !== DAY_SCHEMA_VERSION || typeof record.id !== 'string' || typeof record.date !== 'string' || typeof record.timeZone !== 'string' || !Number.isInteger(record.revision) || !Array.isArray(record.tasks) || !Array.isArray(record.appointments) || !Array.isArray(record.placements) || !Array.isArray(record.overflow)) {
    throw new TypeError('Invalid or unsupported day snapshot')
  }
}
