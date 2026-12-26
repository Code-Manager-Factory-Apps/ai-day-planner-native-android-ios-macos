import { useEffect, useState } from 'react'
import { peers, newRoomCode } from '../services/peers'
import type { PairedDevice, PairingInvite, PendingDevice } from '../services/peers'

/** Pairing only grants access after the host verifies the displayed device identity. */
export function PairDevices({ selectedDay }: { selectedDay?: string }) {
  const [devices, setDevices] = useState<PairedDevice[]>([])
  const [pending, setPending] = useState<PendingDevice[]>([])
  const [invite, setInvite] = useState<PairingInvite | null>(null)
  const [code, setCode] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)

  const refresh = async () => { try { const [paired, requests] = await Promise.all([peers.list(), peers.pending()]); setDevices(paired); setPending(requests) } catch { setStatus('Local peer service is unavailable.') } }
  useEffect(() => { void refresh() }, [])

  const startInvite = async () => {
    setBusy(true); setStatus('')
    try { setInvite(await peers.openInvite(newRoomCode())); setStatus('Room is open briefly. Ask the other person to enter this code.') }
    catch { setStatus('Pairing is unavailable on this build.') }
    finally { setBusy(false) }
  }
  const join = async () => {
    setBusy(true); setStatus('')
    try { const pending = await peers.joinByCode(code); setStatus(`Verify ${pending.label} (${pending.deviceId}) on the inviting device.`); setCode('') }
    catch { setStatus('Code was not accepted or the nearby room is unavailable.') }
    finally { setBusy(false) }
  }
  const share = async () => {
    if (!selectedDay) return
    setBusy(true)
    try { await peers.shareDay(selectedDay); setStatus(`Sharing ${selectedDay} with paired devices.`) }
    catch { setStatus('Could not select this day for sharing.') }
    finally { setBusy(false) }
  }

  return <section className="pair-panel" aria-labelledby="pair-title">
    <p className="eyebrow">Local sharing</p><h2 id="pair-title">Paired devices</h2>
    <p>Pair nearby devices with a short lived code. Only selected days leave this device.</p>
    <div className="pair-actions"><button className="primary-button" disabled={busy} onClick={() => void startInvite()}>Create room code</button>
      <label>Join a nearby room<input value={code} onChange={(event) => setCode(event.target.value.toUpperCase().slice(0, 12))} autoComplete="off" inputMode="text" maxLength={12} /></label>
      <button disabled={busy || code.trim().length < 6} onClick={() => void join()}>Join by code</button>
    </div>
    {invite && <p className="room-code" aria-live="polite">{invite.code}<small>Expires {new Date(invite.expiresAt).toLocaleTimeString()}</small></p>}
    {selectedDay && <button disabled={busy || devices.length === 0} onClick={() => void share()}>Share selected day · {selectedDay}</button>}
    {status && <p role="status">{status}</p>}
    {pending.length > 0 && <div className="pair-pending"><h3>Verify before pairing</h3>{pending.map((request) => <p key={request.deviceId}>{request.label} <code>{request.fingerprint}</code> <button disabled={busy} onClick={async () => { await peers.approve(request.deviceId); await refresh() }}>Approve device</button></p>)}</div>}
    <ul className="paired-list">{devices.map((device) => <li key={device.deviceId}><span><strong>{device.label}</strong><small>{device.connected ? 'Connected' : 'Reconnects when nearby'}</small></span><button onClick={async () => { await peers.unpair(device.deviceId); await refresh() }}>Unpair</button></li>)}</ul>
    <button className="quiet-button" disabled={busy || devices.length === 0} onClick={async () => { try { await peers.reconnect(); await refresh(); setStatus('Checked for paired devices nearby.') } catch { setStatus('Reconnect failed. Check that both devices are on the same local network.') } }}>Reconnect nearby devices</button>
  </section>
}
