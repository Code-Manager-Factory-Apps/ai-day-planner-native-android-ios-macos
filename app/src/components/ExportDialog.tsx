import { invoke } from '@tauri-apps/api/core'
import { useState } from 'react'
import type { DayPlanV1 } from '../contracts'

type ShareResult = 'shared' | 'cancelled'
interface ExportDialogProps { plan: DayPlanV1; onClose: () => void }

/** Native save and share actions. The native bridge owns temp-file cleanup. */
export function ExportDialog({ plan, onClose }: ExportDialogProps) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const exportPdf = async (share: boolean) => {
    setBusy(true); setMessage('')
    try {
      const result = await invoke<ShareResult | null>('plugin:day-services|export_plan_pdf', {
        plan,
        share,
      })
      if (share) setMessage(result === 'shared' ? 'The PDF was handed to the share sheet.' : 'Sharing was cancelled.')
      else setMessage('PDF saved to the selected location.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The PDF could not be exported.')
    } finally { setBusy(false) }
  }
  return (
    <div className="export-dialog__backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <section className="export-dialog" role="dialog" aria-modal="true" aria-labelledby="export-title">
        <button className="export-dialog__close" type="button" onClick={onClose} disabled={busy} aria-label="Close export">×</button>
        <p className="eyebrow">Take your plan with you</p>
        <h2 id="export-title">Export this day</h2>
        <p>A printable PDF includes the schedule, completion, placement notes and anything left unscheduled.</p>
        <div className="export-dialog__actions">
          <button type="button" disabled={busy} onClick={() => void exportPdf(false)}>{busy ? 'Preparing…' : 'Save PDF'}</button>
          <button type="button" disabled={busy} onClick={() => void exportPdf(true)}>Share PDF</button>
        </div>
        <p role="status" aria-live="polite">{message}</p>
      </section>
    </div>
  )
}
