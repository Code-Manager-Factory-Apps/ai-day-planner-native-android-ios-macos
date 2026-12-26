import type { LocalDate, LocalTime, LocalWindow } from './types'

export interface InstantInterval {
  start: number
  end: number
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RE = /^(\d{2}):(\d{2})$/

export function isValidLocalDate(value: string): value is LocalDate {
  const match = DATE_RE.exec(value)
  if (!match) return false
  const [, y, m, d] = match
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  return date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d)
}

export function isValidLocalTime(value: string): value is LocalTime {
  const match = TIME_RE.exec(value)
  return Boolean(match && Number(match[1]) < 24 && Number(match[2]) < 60)
}

function formatter(timeZone: string): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23',
    })
  } catch {
    throw new RangeError(`Unknown time zone: ${timeZone}`)
  }
}

function partsAt(epochMs: number, timeZone: string): Record<string, number> {
  const parts = formatter(timeZone).formatToParts(new Date(epochMs))
  return Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]))
}

function wallAsUtc(date: LocalDate, time: LocalTime): number {
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  return Date.UTC(year!, month! - 1, day!, hour!, minute!)
}

/** Convert wall time to an instant. Repeated DST times choose the earlier instant; skipped times throw. */
export function localDateTimeToInstant(date: LocalDate, time: LocalTime, timeZone: string): Date {
  if (!isValidLocalDate(date)) throw new RangeError(`Invalid local date: ${date}`)
  if (!isValidLocalTime(time)) throw new RangeError(`Invalid local time: ${time}`)
  const target = wallAsUtc(date, time)
  const offsets = new Set<number>()
  for (let delta = -36; delta <= 36; delta += 3) {
    const sample = target + delta * 60 * 60 * 1000
    const p = partsAt(sample, timeZone)
    const represented = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!)
    offsets.add(represented - Math.floor(sample / 1000) * 1000)
  }
  const matches = [...offsets]
    .map((offset) => target - offset)
    .filter((candidate) => {
      const p = partsAt(candidate, timeZone)
      return p.year === Number(date.slice(0, 4)) && p.month === Number(date.slice(5, 7)) && p.day === Number(date.slice(8, 10)) && p.hour === Number(time.slice(0, 2)) && p.minute === Number(time.slice(3, 5))
    })
    .sort((a, b) => a - b)
  if (matches.length === 0) throw new RangeError(`Local time ${date} ${time} does not exist in ${timeZone}`)
  return new Date(matches[0]!)
}

export function validateWindow(window: LocalWindow): void {
  if (!isValidLocalDate(window.date)) throw new RangeError(`Invalid window date: ${window.date}`)
  if (!isValidLocalTime(window.start) || !isValidLocalTime(window.end)) throw new RangeError('Window times must use valid HH:mm values')
  if (window.start >= window.end) throw new RangeError('Window end must be later than its start on the same local date')
  const start = localDateTimeToInstant(window.date, window.start, window.timeZone)
  const end = localDateTimeToInstant(window.date, window.end, window.timeZone)
  if (end <= start) throw new RangeError('Window must have positive elapsed duration')
}

export function windowToInterval(window: LocalWindow): InstantInterval {
  validateWindow(window)
  return {
    start: localDateTimeToInstant(window.date, window.start, window.timeZone).getTime(),
    end: localDateTimeToInstant(window.date, window.end, window.timeZone).getTime(),
  }
}

/** Intervals are start-inclusive and end-exclusive, so touching windows do not overlap. */
export function intervalsOverlap(a: InstantInterval, b: InstantInterval): boolean {
  if (a.end <= a.start || b.end <= b.start) throw new RangeError('Intervals must have positive duration')
  return a.start < b.end && b.start < a.end
}

export function addLocalDays(date: LocalDate, amount: number): LocalDate {
  if (!isValidLocalDate(date) || !Number.isInteger(amount)) throw new RangeError('Expected a valid date and integer day offset')
  const [year, month, day] = date.split('-').map(Number)
  const next = new Date(Date.UTC(year!, month! - 1, day! + amount))
  return `${next.getUTCFullYear().toString().padStart(4, '0')}-${(next.getUTCMonth() + 1).toString().padStart(2, '0')}-${next.getUTCDate().toString().padStart(2, '0')}`
}

