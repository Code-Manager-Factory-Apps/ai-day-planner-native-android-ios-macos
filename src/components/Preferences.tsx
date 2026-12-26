import { useEffect, useId, useState } from 'react'
import type { DayPreferencesV1, LocalTime } from '../contracts'
import { timeToMinutes } from '../engine/validate'

export interface PreferencesProps {
  preferences: DayPreferencesV1
  onChange: (updated: DayPreferencesV1) => void
}

export interface PreferencesFieldErrors {
  dayWindow?: string
  energyWindow?: string
  mealBreakMinutes?: string
  breakMinutes?: string
  maxDeepWorkBlocks?: string
  bufferMinutes?: string
}

export interface PreferencesDraft {
  dayStart: string
  dayEnd: string
  highEnergyStart: string
  highEnergyEnd: string
  mealBreakRaw: string
  breakMinutesRaw: string
  maxDeepWorkBlocksRaw: string
  bufferMinutesRaw: string
  protectFirstHour: boolean
}

function parseNonNegativeInt(raw: string, max: number): number | null {
  if (!raw.trim()) return null
  const num = Number(raw.trim())
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0 || num > max) {
    return null
  }
  return num
}

export function validatePreferencesDraft(draft: PreferencesDraft): {
  valid: boolean
  errors: PreferencesFieldErrors
  parsed?: DayPreferencesV1
} {
  const errors: PreferencesFieldErrors = {}

  const dayStartMin = timeToMinutes(draft.dayStart.trim())
  const dayEndMin = timeToMinutes(draft.dayEnd.trim())
  if (!Number.isFinite(dayStartMin) || !Number.isFinite(dayEndMin)) {
    errors.dayWindow = 'Enter valid 24-hour HH:MM times for day start and end.'
  } else if (dayEndMin <= dayStartMin) {
    errors.dayWindow = 'Day end must be later than day start.'
  }

  const energyStartMin = timeToMinutes(draft.highEnergyStart.trim())
  const energyEndMin = timeToMinutes(draft.highEnergyEnd.trim())
  if (!Number.isFinite(energyStartMin) || !Number.isFinite(energyEndMin)) {
    errors.energyWindow = 'Enter valid 24-hour HH:MM times for your high-energy window.'
  } else if (energyEndMin <= energyStartMin) {
    errors.energyWindow = 'High-energy window end must be later than its start.'
  }

  const mealBreakMinutes = parseNonNegativeInt(draft.mealBreakRaw, 180)
  if (mealBreakMinutes === null) {
    errors.mealBreakMinutes = 'Meal break must be a whole number from 0 to 180 minutes.'
  }

  const breakMinutes = parseNonNegativeInt(draft.breakMinutesRaw, 120)
  if (breakMinutes === null) {
    errors.breakMinutes = 'Break duration must be a whole number from 0 to 120 minutes.'
  }

  const maxDeepRaw = draft.maxDeepWorkBlocksRaw.trim()
  const maxDeepNum = Number(maxDeepRaw)
  const maxDeepWorkBlocks =
    maxDeepRaw &&
    Number.isFinite(maxDeepNum) &&
    Number.isInteger(maxDeepNum) &&
    maxDeepNum >= 1 &&
    maxDeepNum <= 12
      ? maxDeepNum
      : null
  if (maxDeepWorkBlocks === null) {
    errors.maxDeepWorkBlocks = 'Deep-work limit must be a whole number from 1 to 12 blocks.'
  }

  const bufferMinutes = parseNonNegativeInt(draft.bufferMinutesRaw, 60)
  if (bufferMinutes === null) {
    errors.bufferMinutes = 'Buffer between items must be a whole number from 0 to 60 minutes.'
  }

  const valid = Object.keys(errors).length === 0
  if (!valid) {
    return { valid: false, errors }
  }

  return {
    valid: true,
    errors,
    parsed: {
      dayStart: draft.dayStart.trim() as LocalTime,
      dayEnd: draft.dayEnd.trim() as LocalTime,
      highEnergyStart: draft.highEnergyStart.trim() as LocalTime,
      highEnergyEnd: draft.highEnergyEnd.trim() as LocalTime,
      mealBreakMinutes: mealBreakMinutes!,
      breakMinutes: breakMinutes!,
      maxDeepWorkBlocks: maxDeepWorkBlocks!,
      bufferMinutes: bufferMinutes!,
      protectFirstHour: draft.protectFirstHour,
    },
  }
}

function toDraft(preferences: DayPreferencesV1): PreferencesDraft {
  return {
    dayStart: preferences.dayStart,
    dayEnd: preferences.dayEnd,
    highEnergyStart: preferences.highEnergyStart,
    highEnergyEnd: preferences.highEnergyEnd,
    mealBreakRaw: String(preferences.mealBreakMinutes),
    breakMinutesRaw: String(preferences.breakMinutes),
    maxDeepWorkBlocksRaw: String(preferences.maxDeepWorkBlocks),
    bufferMinutesRaw: String(preferences.bufferMinutes),
    protectFirstHour: preferences.protectFirstHour,
  }
}

/**
 * Day and energy windows, meal/break/buffer durations, deep-work limit, and first-hour protection.
 * Invalid entries keep the user's draft input and show an inline correction message.
 */
export function Preferences({ preferences, onChange }: PreferencesProps) {
  const baseId = useId()
  const [draft, setDraft] = useState<PreferencesDraft>(() => toDraft(preferences))

  useEffect(() => {
    setDraft(toDraft(preferences))
  }, [
    preferences.dayStart,
    preferences.dayEnd,
    preferences.highEnergyStart,
    preferences.highEnergyEnd,
    preferences.mealBreakMinutes,
    preferences.breakMinutes,
    preferences.maxDeepWorkBlocks,
    preferences.bufferMinutes,
    preferences.protectFirstHour,
  ])

  const validation = validatePreferencesDraft(draft)

  function updateDraft(patch: Partial<PreferencesDraft>) {
    const next = { ...draft, ...patch }
    setDraft(next)
    const check = validatePreferencesDraft(next)
    if (check.valid && check.parsed) {
      onChange(check.parsed)
    }
  }

  return (
    <section className="preferences-panel" aria-labelledby={`${baseId}-heading`}>
      <div className="section-header">
        <h2 id={`${baseId}-heading`} className="section-title">
          Day preferences
        </h2>
        <p className="section-subtitle">
          Shape your available hours, focus energy, and recovery space.
        </p>
      </div>

      <fieldset className="pref-fieldset">
        <legend className="pref-legend">Day window</legend>
        <div className="pref-grid-two">
          <div className="field-group">
            <label className="field-label" htmlFor={`${baseId}-day-start`}>
              Day start
            </label>
            <input
              id={`${baseId}-day-start`}
              type="time"
              className="text-input"
              value={draft.dayStart}
              aria-invalid={Boolean(validation.errors.dayWindow)}
              aria-describedby={
                validation.errors.dayWindow ? `${baseId}-day-err` : undefined
              }
              onChange={(event) => updateDraft({ dayStart: event.target.value })}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor={`${baseId}-day-end`}>
              Day end
            </label>
            <input
              id={`${baseId}-day-end`}
              type="time"
              className="text-input"
              value={draft.dayEnd}
              aria-invalid={Boolean(validation.errors.dayWindow)}
              aria-describedby={
                validation.errors.dayWindow ? `${baseId}-day-err` : undefined
              }
              onChange={(event) => updateDraft({ dayEnd: event.target.value })}
            />
          </div>
        </div>
        {validation.errors.dayWindow && (
          <p id={`${baseId}-day-err`} className="field-error" role="alert">
            {validation.errors.dayWindow}
          </p>
        )}
      </fieldset>

      <fieldset className="pref-fieldset">
        <legend className="pref-legend">High-energy window</legend>
        <div className="pref-grid-two">
          <div className="field-group">
            <label className="field-label" htmlFor={`${baseId}-energy-start`}>
              Peak focus starts
            </label>
            <input
              id={`${baseId}-energy-start`}
              type="time"
              className="text-input"
              value={draft.highEnergyStart}
              aria-invalid={Boolean(validation.errors.energyWindow)}
              aria-describedby={
                validation.errors.energyWindow ? `${baseId}-energy-err` : undefined
              }
              onChange={(event) => updateDraft({ highEnergyStart: event.target.value })}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor={`${baseId}-energy-end`}>
              Peak focus ends
            </label>
            <input
              id={`${baseId}-energy-end`}
              type="time"
              className="text-input"
              value={draft.highEnergyEnd}
              aria-invalid={Boolean(validation.errors.energyWindow)}
              aria-describedby={
                validation.errors.energyWindow ? `${baseId}-energy-err` : undefined
              }
              onChange={(event) => updateDraft({ highEnergyEnd: event.target.value })}
            />
          </div>
        </div>
        {validation.errors.energyWindow && (
          <p id={`${baseId}-energy-err`} className="field-error" role="alert">
            {validation.errors.energyWindow}
          </p>
        )}
      </fieldset>

      <fieldset className="pref-fieldset">
        <legend className="pref-legend">Meals, breaks, and pacing</legend>
        <div className="pref-grid-two">
          <div className="field-group">
            <label className="field-label" htmlFor={`${baseId}-meal`}>
              Meal break (minutes)
            </label>
            <input
              id={`${baseId}-meal`}
              type="number"
              inputMode="numeric"
              min={0}
              max={180}
              step={5}
              className="text-input"
              value={draft.mealBreakRaw}
              aria-invalid={Boolean(validation.errors.mealBreakMinutes)}
              aria-describedby={
                validation.errors.mealBreakMinutes ? `${baseId}-meal-err` : undefined
              }
              onChange={(event) => updateDraft({ mealBreakRaw: event.target.value })}
            />
            {validation.errors.mealBreakMinutes && (
              <p id={`${baseId}-meal-err`} className="field-error" role="alert">
                {validation.errors.mealBreakMinutes}
              </p>
            )}
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor={`${baseId}-break`}>
              Break duration (minutes)
            </label>
            <input
              id={`${baseId}-break`}
              type="number"
              inputMode="numeric"
              min={0}
              max={120}
              step={5}
              className="text-input"
              value={draft.breakMinutesRaw}
              aria-invalid={Boolean(validation.errors.breakMinutes)}
              aria-describedby={
                validation.errors.breakMinutes ? `${baseId}-break-err` : undefined
              }
              onChange={(event) => updateDraft({ breakMinutesRaw: event.target.value })}
            />
            {validation.errors.breakMinutes && (
              <p id={`${baseId}-break-err`} className="field-error" role="alert">
                {validation.errors.breakMinutes}
              </p>
            )}
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor={`${baseId}-buffer`}>
              Buffer between items (minutes)
            </label>
            <input
              id={`${baseId}-buffer`}
              type="number"
              inputMode="numeric"
              min={0}
              max={60}
              step={5}
              className="text-input"
              value={draft.bufferMinutesRaw}
              aria-invalid={Boolean(validation.errors.bufferMinutes)}
              aria-describedby={
                validation.errors.bufferMinutes ? `${baseId}-buffer-err` : undefined
              }
              onChange={(event) => updateDraft({ bufferMinutesRaw: event.target.value })}
            />
            {validation.errors.bufferMinutes && (
              <p id={`${baseId}-buffer-err`} className="field-error" role="alert">
                {validation.errors.bufferMinutes}
              </p>
            )}
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor={`${baseId}-deep-limit`}>
              Deep-work limit before break
            </label>
            <input
              id={`${baseId}-deep-limit`}
              type="number"
              inputMode="numeric"
              min={1}
              max={12}
              step={1}
              className="text-input"
              value={draft.maxDeepWorkBlocksRaw}
              aria-invalid={Boolean(validation.errors.maxDeepWorkBlocks)}
              aria-describedby={
                validation.errors.maxDeepWorkBlocks ? `${baseId}-deep-err` : undefined
              }
              onChange={(event) =>
                updateDraft({ maxDeepWorkBlocksRaw: event.target.value })
              }
            />
            {validation.errors.maxDeepWorkBlocks && (
              <p id={`${baseId}-deep-err`} className="field-error" role="alert">
                {validation.errors.maxDeepWorkBlocks}
              </p>
            )}
          </div>
        </div>
      </fieldset>

      <div className="pref-toggle-row">
        <label className="checkbox-label" htmlFor={`${baseId}-protect-first`}>
          <input
            id={`${baseId}-protect-first`}
            type="checkbox"
            checked={draft.protectFirstHour}
            onChange={(event) => updateDraft({ protectFirstHour: event.target.checked })}
          />
          <span>
            Protect first hour
            <small className="field-hint">
              Keep the first hour of the day free from flexible tasks (fixed appointments still stay).
            </small>
          </span>
        </label>
      </div>
    </section>
  )
}
