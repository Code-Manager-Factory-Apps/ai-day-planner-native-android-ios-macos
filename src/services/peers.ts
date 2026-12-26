import { invoke } from '@tauri-apps/api/core'
import type { DayRecordV1 } from '../contracts'

export interface PairedDevice { deviceId: string; label: string; approvedAt: string; connected: boolean }
export interface PendingDevice { deviceId: string; label: string; fingerprint: string }
export interface PairingInvite { code: string; expiresAt: string; discoveryName: string }
export interface PeerConflict { current: DayRecordV1; proposed: DayRecordV1 }

/** Peer commands are deliberately scoped; private days are never sent unless selected. */
export const peers = {
  openInvite: (code: string) => invoke<PairingInvite>('peer_invite_open', { code }),
  joinByCode: (code: string) => invoke<{ deviceId: string; label: string }>('peer_invite_join', { code: code.trim().toUpperCase() }),
  approve: (deviceId: string) => invoke<void>('peer_device_approve', { deviceId }),
  list: () => invoke<PairedDevice[]>('peer_devices_list'),
  pending: () => invoke<PendingDevice[]>('peer_pending_list'),
  shareDay: (date: string) => invoke<void>('peer_day_select', { date }),
  unpair: (deviceId: string) => invoke<void>('peer_device_unpair', { deviceId }),
  reconnect: () => invoke<void>('peer_reconnect'),
  resolve: (date: string, chosen: DayRecordV1) => invoke<DayRecordV1>('peer_conflict_resolve', { date, chosen }),
}

export function newRoomCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('')
}
