//! Small, deterministic state machine for invitation and shared-day trust.
//!
//! The transport must call these checks only after authenticating the device over
//! a pinned TLS session. Room codes are single-use and never act as reconnect keys.
use std::collections::{BTreeMap, BTreeSet};

pub const MAX_PARTICIPANTS: usize = 30;
pub const MAX_CODE_ATTEMPTS: u8 = 5;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PeerError { InvalidCode, Expired, AttemptsExceeded, Untrusted, Revoked, Capacity, NotSelected, InvalidRevision }

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Version<T> { pub revision: u64, pub base_revision: u64, pub value: T }

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ApplyResult<T> { Applied(Version<T>), Conflict { current: Version<T>, proposed: Version<T> } }

#[derive(Debug, Clone)]
struct Invitation { code: String, expires_at_ms: u64, consumed: bool, failures: u8 }

#[derive(Debug, Clone)]
pub struct Peer { pub device_id: String, pub label: String, pub approved_at_ms: u64, pub revoked: bool }

/// Local coordinator. No private data is present unless a day is explicitly selected.
pub struct PeerCoordinator<T: Clone> {
    invitation: Option<Invitation>, pending: BTreeSet<String>, peers: BTreeMap<String, Peer>, selected_days: BTreeSet<String>, days: BTreeMap<String, Version<T>>,
}

impl<T: Clone> Default for PeerCoordinator<T> { fn default() -> Self { Self::new() } }

impl<T: Clone> PeerCoordinator<T> {
    pub fn new() -> Self { Self { invitation: None, pending: BTreeSet::new(), peers: BTreeMap::new(), selected_days: BTreeSet::new(), days: BTreeMap::new() } }

    /// Caller supplies a cryptographically random, human-readable code and a monotonic expiry.
    pub fn open_invitation(&mut self, code: String, now_ms: u64, lifetime_ms: u64) -> Result<(), PeerError> {
        if code.len() < 6 || code.len() > 12 || !code.bytes().all(|b| b.is_ascii_alphanumeric()) || lifetime_ms == 0 { return Err(PeerError::InvalidCode); }
        self.invitation = Some(Invitation { code, expires_at_ms: now_ms.saturating_add(lifetime_ms), consumed: false, failures: 0 }); Ok(())
    }

    /// A valid code yields a pending device identity; user approval remains a separate call.
    pub fn verify_invitation(&mut self, code: &str, device_id: &str, now_ms: u64) -> Result<(), PeerError> {
        if device_id.is_empty() || device_id.len() > 128 { return Err(PeerError::Untrusted); }
        let invite = self.invitation.as_mut().ok_or(PeerError::InvalidCode)?;
        if now_ms >= invite.expires_at_ms { return Err(PeerError::Expired); }
        if invite.consumed { return Err(PeerError::InvalidCode); }
        if invite.failures >= MAX_CODE_ATTEMPTS { return Err(PeerError::AttemptsExceeded); }
        if invite.code != code { invite.failures += 1; return if invite.failures >= MAX_CODE_ATTEMPTS { Err(PeerError::AttemptsExceeded) } else { Err(PeerError::InvalidCode) }; }
        invite.consumed = true; self.pending.insert(device_id.to_string()); Ok(())
    }

    /// Call only after TLS peer identity confirmation and an explicit local approval gesture.
    pub fn approve_device(&mut self, device_id: String, label: String, now_ms: u64) -> Result<(), PeerError> {
        if device_id.is_empty() || device_id.len() > 128 || label.len() > 80 { return Err(PeerError::Untrusted); }
        if !self.pending.remove(&device_id) { return Err(PeerError::Untrusted); }
        if self.peers.values().filter(|p| !p.revoked).count() >= MAX_PARTICIPANTS { return Err(PeerError::Capacity); }
        self.peers.insert(device_id.clone(), Peer { device_id, label, approved_at_ms: now_ms, revoked: false }); Ok(())
    }

    pub fn unpair(&mut self, device_id: &str) -> Result<(), PeerError> { let p = self.peers.get_mut(device_id).ok_or(PeerError::Untrusted)?; p.revoked = true; Ok(()) }
    pub fn paired_devices(&self) -> Vec<Peer> { self.peers.values().filter(|p| !p.revoked).cloned().collect() }

    pub fn select_day(&mut self, day_id: String, initial: Version<T>) -> Result<(), PeerError> {
        if day_id.is_empty() || day_id.len() > 10 || initial.revision == 0 || initial.base_revision >= initial.revision { return Err(PeerError::InvalidRevision); }
        self.selected_days.insert(day_id.clone()); self.days.insert(day_id, initial); Ok(())
    }

    /// Authorization is checked on every message, including reconnects and queued edits.
    pub fn apply(&mut self, device_id: &str, day_id: &str, proposed: Version<T>) -> Result<ApplyResult<T>, PeerError> {
        match self.peers.get(device_id) { None => return Err(PeerError::Untrusted), Some(p) if p.revoked => return Err(PeerError::Revoked), _ => () }
        if !self.selected_days.contains(day_id) { return Err(PeerError::NotSelected); }
        let current = self.days.get(day_id).ok_or(PeerError::NotSelected)?.clone();
        if proposed.revision != proposed.base_revision.saturating_add(1) { return Err(PeerError::InvalidRevision); }
        if proposed.base_revision != current.revision { return Ok(ApplyResult::Conflict { current, proposed }); }
        self.days.insert(day_id.to_string(), proposed.clone()); Ok(ApplyResult::Applied(proposed))
    }
}
