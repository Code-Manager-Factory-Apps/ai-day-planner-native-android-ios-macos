import { describe, expect, it } from 'vitest'
import { dayTemplates, sampleDay, snapshotFromJson, snapshotToJson } from './examples'
import { addLocalDays, intervalsOverlap, localDateTimeToInstant, validateWindow, windowToInterval } from './time'

describe('local clock and day windows', () => {
  it('treats touching intervals as non-overlapping', () => {
    expect(intervalsOverlap({ start: 10, end: 20 }, { start: 20, end: 35 })).toBe(false)
    expect(intervalsOverlap({ start: 10, end: 21 }, { start: 20, end: 35 })).toBe(true)
  })

  it('rejects invalid and reversed same-day windows', () => {
    expect(() => validateWindow({ date: '2026-02-30', start: '08:00', end: '09:00', timeZone: 'UTC' })).toThrow()
    expect(() => validateWindow({ date: '2026-02-28', start: '09:00', end: '09:00', timeZone: 'UTC' })).toThrow()
    expect(() => validateWindow({ date: '2026-02-28', start: '18:00', end: '09:00', timeZone: 'UTC' })).toThrow()
    expect(() => validateWindow({ date: '2026-02-28', start: '08:00', end: '09:00', timeZone: 'Mars/Olympus' })).toThrow()
  })

  it('handles daylight-saving gaps and elapsed time across a transition', () => {
    expect(() => localDateTimeToInstant('2026-03-08', '02:30', 'America/New_York')).toThrow(/does not exist/)
    const interval = windowToInterval({ date: '2026-03-08', start: '01:30', end: '03:30', timeZone: 'America/New_York' })
    expect(interval.end - interval.start).toBe(60 * 60 * 1000)
  })

  it('uses the earlier instant for repeated wall times when clocks fall back', () => {
    expect(localDateTimeToInstant('2026-11-01', '01:30', 'America/New_York').toISOString()).toBe('2026-11-01T05:30:00.000Z')
  })

  it('changes dates by calendar day and crosses month and year boundaries', () => {
    expect(addLocalDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addLocalDays('2027-01-01', -1)).toBe('2026-12-31')
  })

  it('round-trips complete day snapshots and exposes reusable templates', () => {
    expect(snapshotFromJson(snapshotToJson(sampleDay))).toEqual(sampleDay)
    expect(sampleDay.tasks).toHaveLength(8)
    expect(sampleDay.appointments).toHaveLength(2)
    expect(sampleDay.tasks.filter((task) => task.dueAt)).toHaveLength(4)
    expect(dayTemplates.map((template) => template.id)).toEqual(['template-office', 'template-errand', 'template-household'])
  })
})
