import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { createSchedule } from '../engine/schedule'
import {
  Intake,
  parseBrainDumpLines,
  sampleDayToPlanInput,
  shouldConfirmReplace,
} from './Intake'
import { Preferences, validatePreferencesDraft } from './Preferences'
import { TaskEditor, validateTaskDraft } from './TaskEditor'

describe('brain dump multiline capture', () => {
  it('parses tasks with durations, deadlines, priorities, work kinds, and fixed appointments', () => {
    const input = [
      'Draft the client proposal 75m !must deep-focus due 16:00',
      'Review the project budget 45m must deep due 12:00',
      'Send the supplier invoice 20m must light due 15:00',
      'Call the print shop 15m should call due 17:00',
      'Pick up groceries 35m should errand',
      'Sort receipts 25m could light',
      'Take a short walk 20m should light',
      'Tidy meeting notes 30m could light',
      'Team stand-up 10:30-11:00',
      'Design review 14:00-15:00',
    ].join('\n')

    const result = parseBrainDumpLines(input)
    expect(result.errors).toEqual([])
    expect(result.items).toHaveLength(10)

    expect(result.items[0]).toMatchObject({
      title: 'Draft the client proposal',
      estimateMinutes: 75,
      importance: 'must',
      kind: 'deep-focus',
      dueAt: '16:00',
      doToday: true,
    })

    expect(result.items[8]).toMatchObject({
      title: 'Team stand-up',
      fixedStart: '10:30',
      fixedEnd: '11:00',
      estimateMinutes: 30,
      importance: 'must',
    })

    expect(result.items[9]).toMatchObject({
      title: 'Design review',
      fixedStart: '14:00',
      fixedEnd: '15:00',
      estimateMinutes: 60,
    })
  })

  it('explains invalid lines without dropping the user text', () => {
    const result = parseBrainDumpLines(
      [
        'Stand-up 11:00-10:30',
        'Call client due 29:00',
        '45m !must',
      ].join('\n'),
    )

    expect(result.items).toEqual([])
    expect(result.errors).toHaveLength(3)
    expect(result.errors[0]!.message).toContain('later than start time')
    expect(result.errors[1]!.message).toContain('24-hour HH:MM')
    expect(result.errors[2]!.message).toContain('add a task name')
  })
})

describe('sample loading guard and scheduling', () => {
  it('never silently replaces existing tasks or unsaved draft text', () => {
    const sample = sampleDayToPlanInput()
    expect(shouldConfirmReplace([], '')).toBe(false)
    expect(shouldConfirmReplace([], '   ')).toBe(false)
    expect(shouldConfirmReplace([], 'Buy milk')).toBe(true)
    expect(shouldConfirmReplace([sample.items[0]!], '')).toBe(true)
  })

  it('builds a valid conflict-free schedule from the sample day input', () => {
    const sample = sampleDayToPlanInput()
    expect(sample.items).toHaveLength(10)

    const scheduled = createSchedule({
      date: sample.date,
      timeZone: sample.timeZone,
      preferences: sample.preferences,
      items: sample.items,
      updatedAt: '2026-12-28T08:00:00+06:00',
    })

    expect(scheduled.errors).toEqual([])
    expect(scheduled.plan.blocks.length).toBeGreaterThanOrEqual(10)
    expect(
      scheduled.plan.blocks.some(
        (b) => b.kind === 'appointment' && b.start === '10:30' && b.end === '11:00',
      ),
    ).toBe(true)
    expect(
      scheduled.plan.blocks.some(
        (b) => b.kind === 'appointment' && b.start === '14:00' && b.end === '15:00',
      ),
    ).toBe(true)
  })
})

describe('TaskEditor and Preferences validation', () => {
  it('retains invalid task inputs and explains corrections', () => {
    const badEstimate = validateTaskDraft({
      title: 'Write notes',
      estimateRaw: '0',
      dueAt: '',
      hasFixedTime: false,
      fixedStart: '',
      fixedEnd: '',
    })
    expect(badEstimate.valid).toBe(false)
    expect(badEstimate.errors.estimateMinutes).toContain('between 1 and 720')

    const badFixed = validateTaskDraft({
      title: 'Clinic visit',
      estimateRaw: '30',
      dueAt: '25:99',
      hasFixedTime: true,
      fixedStart: '14:00',
      fixedEnd: '13:30',
    })
    expect(badFixed.valid).toBe(false)
    expect(badFixed.errors.dueAt).toContain('HH:MM')
    expect(badFixed.errors.fixedTime).toContain('later than the fixed start time')
  })

  it('validates day window, energy window, breaks, buffer, and deep-work limit', () => {
    const invalid = validatePreferencesDraft({
      dayStart: '18:00',
      dayEnd: '08:00',
      highEnergyStart: '12:00',
      highEnergyEnd: '09:00',
      mealBreakRaw: '-5',
      breakMinutesRaw: '200',
      maxDeepWorkBlocksRaw: '0',
      bufferMinutesRaw: '-1',
      protectFirstHour: true,
    })

    expect(invalid.valid).toBe(false)
    expect(invalid.errors.dayWindow).toContain('Day end must be later')
    expect(invalid.errors.energyWindow).toContain('High-energy window end')
    expect(invalid.errors.mealBreakMinutes).toContain('0 to 180')
    expect(invalid.errors.breakMinutes).toContain('0 to 120')
    expect(invalid.errors.maxDeepWorkBlocks).toContain('1 to 12')
    expect(invalid.errors.bufferMinutes).toContain('0 to 60')
  })
})

describe('accessible markup for phone and desktop navigation', () => {
  it('renders Intake, TaskEditor, Preferences, and App with accessible landmarks and controls', () => {
    const sample = sampleDayToPlanInput()

    const bumpable = sample.items.find((item) => item.importance !== 'must')!
    const intakeHtml = renderToStaticMarkup(
      <Intake
        items={[sample.items[0]!, bumpable]}
        onItemsChange={vi.fn()}
        onLoadSample={vi.fn()}
        onBuildDay={vi.fn()}
        onBumpImportance={vi.fn()}
      />,
    )
    expect(intakeHtml).toContain('Quick multiline capture')
    expect(intakeHtml).toContain('Load sample day')
    expect(intakeHtml).toContain('Build day')
    expect(intakeHtml).toContain('Bump priority for')

    const editorHtml = renderToStaticMarkup(
      <TaskEditor
        item={sample.items[0]!}
        onChange={vi.fn()}
        onRemove={vi.fn()}
        onBumpImportance={vi.fn()}
      />,
    )
    expect(editorHtml).toContain('Deep focus')
    expect(editorHtml).toContain('Do today')
    expect(editorHtml).toContain('Fixed appointment time')

    const prefsHtml = renderToStaticMarkup(
      <Preferences preferences={sample.preferences} onChange={vi.fn()} />,
    )
    expect(prefsHtml).toContain('Day window')
    expect(prefsHtml).toContain('High-energy window')
    expect(prefsHtml).toContain('Meal break (minutes)')
    expect(prefsHtml).toContain('Break duration (minutes)')
    expect(prefsHtml).toContain('Buffer between items (minutes)')
    expect(prefsHtml).toContain('Deep-work limit before break')
    expect(prefsHtml).toContain('Protect first hour')

    const appHtml = renderToStaticMarkup(<App />)
    expect(appHtml).toContain('role="tablist"')
    expect(appHtml).toContain('role="tab"')
    expect(appHtml).toContain('role="tabpanel"')
    expect(appHtml).toContain('aria-label="Planner sections"')
    expect(appHtml).toContain('aria-label="Planning inputs"')
    expect(appHtml).toContain('Ready offline')
  })
})
