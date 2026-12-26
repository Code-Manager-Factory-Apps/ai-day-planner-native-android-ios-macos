import { useState } from 'react'
import {
  CONTRACT_VERSION,
  type DayItemV1,
  type DayPlanV1,
  type DayPreferencesV1,
  type DayRecordV1,
  type LocalDate,
  type TemplateRecordV1,
} from '../contracts'
import { isValidLocalDate } from '../domain/time'
import { createSchedule } from '../engine/schedule'

export const TEMPLATE_STORAGE_KEY = 'dayloom:templates:v1'

export interface TemplatesProps {
  templates: TemplateRecordV1[]
  currentPlan?: DayPlanV1
  targetDate: LocalDate
  timeZone: string
  hasExistingPlan?: boolean
  onApplyTemplate: (record: DayRecordV1, template: TemplateRecordV1) => void
  onCreateTemplate: (template: TemplateRecordV1) => void
  onRenameTemplate: (templateId: string, nextName: string) => void
  onDeleteTemplate: (templateId: string) => void
}

function defaultIdFactory(prefix: string): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${prefix}-${globalThis.crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

const DEFAULT_PREFS: DayPreferencesV1 = {
  dayStart: '08:30',
  dayEnd: '17:30',
  highEnergyStart: '09:00',
  highEnergyEnd: '12:00',
  mealBreakMinutes: 45,
  breakMinutes: 10,
  maxDeepWorkBlocks: 2,
  bufferMinutes: 10,
  protectFirstHour: false,
}

export function createDefaultTemplates(nowIso = '2026-12-26T08:00:00Z'): TemplateRecordV1[] {
  return [
    {
      contractVersion: CONTRACT_VERSION,
      id: 'template-office',
      name: 'Office day',
      preferences: { ...DEFAULT_PREFS },
      items: [
        {
          id: 'office-focus',
          title: 'Focus project work',
          estimateMinutes: 90,
          importance: 'must',
          kind: 'deep-focus',
          doToday: true,
        },
        {
          id: 'office-admin',
          title: 'Clear essential admin',
          estimateMinutes: 30,
          importance: 'should',
          kind: 'light',
          doToday: true,
        },
        {
          id: 'office-calls',
          title: 'Return work calls',
          estimateMinutes: 25,
          importance: 'should',
          kind: 'call',
          doToday: true,
        },
      ],
      updatedAt: nowIso,
    },
    {
      contractVersion: CONTRACT_VERSION,
      id: 'template-errand',
      name: 'Errand Saturday',
      preferences: {
        ...DEFAULT_PREFS,
        dayStart: '09:00',
        dayEnd: '16:00',
        highEnergyStart: '10:00',
        highEnergyEnd: '12:00',
      },
      items: [
        {
          id: 'errand-market',
          title: 'Visit the market',
          estimateMinutes: 45,
          importance: 'must',
          kind: 'errand',
          doToday: true,
        },
        {
          id: 'errand-pharmacy',
          title: 'Stop by the pharmacy',
          estimateMinutes: 20,
          importance: 'should',
          kind: 'errand',
          doToday: true,
        },
        {
          id: 'errand-pickup',
          title: 'Collect the parcel',
          estimateMinutes: 20,
          importance: 'should',
          kind: 'errand',
          doToday: true,
        },
      ],
      updatedAt: nowIso,
    },
    {
      contractVersion: CONTRACT_VERSION,
      id: 'template-household',
      name: 'Household day',
      preferences: {
        ...DEFAULT_PREFS,
        dayStart: '09:00',
        dayEnd: '17:00',
      },
      items: [
        {
          id: 'home-laundry',
          title: 'Run and fold laundry',
          estimateMinutes: 45,
          importance: 'should',
          kind: 'light',
          doToday: true,
        },
        {
          id: 'home-kitchen',
          title: 'Reset the kitchen',
          estimateMinutes: 35,
          importance: 'must',
          kind: 'light',
          doToday: true,
        },
        {
          id: 'home-supplies',
          title: 'Buy shared supplies',
          estimateMinutes: 30,
          importance: 'should',
          kind: 'errand',
          doToday: true,
        },
        {
          id: 'home-checkin',
          title: 'Household check-in call',
          estimateMinutes: 20,
          importance: 'could',
          kind: 'call',
          doToday: true,
        },
      ],
      updatedAt: nowIso,
    },
  ]
}

/**
 * Creates a reusable template from a day plan.
 * Strips day-specific dates, completion states, locks, and any sharing metadata.
 */
export function createTemplateFromDay(
  plan: DayPlanV1,
  name: string,
  nowIso: string,
  idFactory: (prefix: string) => string = defaultIdFactory,
): TemplateRecordV1 {
  const trimmed = name.trim()
  if (!trimmed) {
    throw new RangeError('Template name cannot be empty.')
  }

  const items: DayItemV1[] = plan.items.map((item) => ({
    ...item,
    id: idFactory('tpl-item'),
  }))

  return {
    contractVersion: CONTRACT_VERSION,
    id: idFactory('template'),
    name: trimmed,
    preferences: { ...plan.preferences },
    items,
    updatedAt: nowIso,
  }
}

/**
 * Applies a template to `targetDate`, generating fresh item and block IDs,
 * revision 1, and a clean schedule without inherited completion or sharing.
 */
export function applyTemplateToDay(
  template: TemplateRecordV1,
  targetDate: LocalDate,
  timeZone: string,
  nowIso: string,
  idFactory: (prefix: string) => string = defaultIdFactory,
): DayRecordV1 {
  if (!isValidLocalDate(targetDate)) {
    throw new RangeError(`Invalid target date: ${targetDate}`)
  }

  const freshItems: DayItemV1[] = template.items.map((item) => ({
    ...item,
    id: idFactory('item'),
  }))

  const scheduled = createSchedule({
    date: targetDate,
    timeZone,
    preferences: { ...template.preferences },
    items: freshItems,
    updatedAt: nowIso,
  })

  const freshBlocks = scheduled.plan.blocks.map((block) => ({
    ...block,
    id: idFactory('block'),
    status: 'planned' as const,
  }))

  return {
    contractVersion: CONTRACT_VERSION,
    id: targetDate,
    revision: 1,
    plan: {
      ...scheduled.plan,
      date: targetDate,
      timeZone,
      blocks: freshBlocks,
      updatedAt: nowIso,
    },
  }
}

export function renameTemplate(
  template: TemplateRecordV1,
  nextName: string,
  nowIso: string,
): TemplateRecordV1 {
  const trimmed = nextName.trim()
  if (!trimmed) {
    throw new RangeError('Template name cannot be empty.')
  }
  return {
    ...template,
    name: trimmed,
    updatedAt: nowIso,
  }
}

export function deleteTemplate(
  templates: TemplateRecordV1[],
  templateId: string,
): TemplateRecordV1[] {
  return templates.filter((entry) => entry.id !== templateId)
}

export function loadSavedTemplates(
  storage: Pick<Storage, 'getItem'> | undefined = typeof globalThis !== 'undefined' ? globalThis.localStorage : undefined,
): TemplateRecordV1[] {
  if (!storage) return createDefaultTemplates()
  try {
    const raw = storage.getItem(TEMPLATE_STORAGE_KEY)
    if (!raw) return createDefaultTemplates()
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return createDefaultTemplates()
    return parsed as TemplateRecordV1[]
  } catch {
    return createDefaultTemplates()
  }
}

export function saveTemplatesToStorage(
  templates: TemplateRecordV1[],
  storage: Pick<Storage, 'setItem'> | undefined = typeof globalThis !== 'undefined' ? globalThis.localStorage : undefined,
): void {
  if (!storage) return
  try {
    storage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(templates))
  } catch {
    // Non-fatal in preview mode.
  }
}

export function Templates({
  templates,
  currentPlan,
  targetDate,
  timeZone,
  hasExistingPlan = false,
  onApplyTemplate,
  onCreateTemplate,
  onRenameTemplate,
  onDeleteTemplate,
}: TemplatesProps) {
  const [newName, setNewName] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [confirmApplyId, setConfirmApplyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handleCreate = () => {
    if (!currentPlan) return
    const trimmed = newName.trim()
    if (!trimmed) {
      setError('Enter a name for the new template.')
      return
    }
    setError(null)
    const created = createTemplateFromDay(currentPlan, trimmed, new Date().toISOString())
    onCreateTemplate(created)
    setNewName('')
  }

  const handleApply = (template: TemplateRecordV1) => {
    if (hasExistingPlan && confirmApplyId !== template.id) {
      setConfirmApplyId(template.id)
      return
    }
    setError(null)
    setConfirmApplyId(null)
    const record = applyTemplateToDay(template, targetDate, timeZone, new Date().toISOString())
    onApplyTemplate(record, template)
  }

  const handleRenameCommit = (templateId: string) => {
    const trimmed = renameDraft.trim()
    if (!trimmed) {
      setError('Template name cannot be empty.')
      return
    }
    setError(null)
    onRenameTemplate(templateId, trimmed)
    setRenamingId(null)
    setRenameDraft('')
  }

  return (
    <section className="templates-panel" aria-label="Day templates">
      <header className="templates-panel__header">
        <div>
          <h2>Templates</h2>
          <p className="templates-panel__subtitle">
            Reuse day structures on {targetDate} with fresh IDs and no carried-over completion.
          </p>
        </div>
      </header>

      {error ? (
        <p className="templates-panel__error" role="alert">
          {error}
        </p>
      ) : null}

      {currentPlan ? (
        <div className="templates-create">
          <label className="templates-create__label">
            <span>Save current day as template</span>
            <input
              type="text"
              placeholder="e.g. Deep work Thursday"
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
            />
          </label>
          <button type="button" onClick={handleCreate}>
            Save template
          </button>
        </div>
      ) : null}

      {templates.length === 0 ? (
        <p className="templates-panel__empty">
          No templates saved yet. Save your current day to create one.
        </p>
      ) : (
        <ul className="templates-list">
          {templates.map((template) => {
            const isRenaming = renamingId === template.id
            const awaitingConfirm = confirmApplyId === template.id

            return (
              <li key={template.id} className="template-card">
                <div className="template-card__info">
                  {isRenaming ? (
                    <div className="template-card__rename">
                      <input
                        type="text"
                        aria-label={`Rename ${template.name}`}
                        value={renameDraft}
                        onChange={(event) => setRenameDraft(event.target.value)}
                      />
                      <button type="button" onClick={() => handleRenameCommit(template.id)}>
                        Save name
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(null)
                          setRenameDraft('')
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <>
                      <strong className="template-card__name">{template.name}</strong>
                      <span className="template-card__meta">
                        {template.preferences.dayStart}–{template.preferences.dayEnd} ·{' '}
                        {template.items.length} items
                      </span>
                    </>
                  )}
                </div>

                <div className="template-card__actions">
                  <button
                    type="button"
                    className="template-card__apply"
                    onClick={() => handleApply(template)}
                  >
                    {awaitingConfirm ? `Confirm replace ${targetDate}` : `Apply to ${targetDate}`}
                  </button>

                  {awaitingConfirm ? (
                    <button
                      type="button"
                      onClick={() => setConfirmApplyId(null)}
                    >
                      Keep current day
                    </button>
                  ) : null}

                  {!isRenaming ? (
                    <button
                      type="button"
                      onClick={() => {
                        setRenamingId(template.id)
                        setRenameDraft(template.name)
                      }}
                    >
                      Rename
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => onDeleteTemplate(template.id)}
                  >
                    Delete
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
