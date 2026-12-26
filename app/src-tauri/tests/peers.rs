#[path = "../src/peers/mod.rs"]
mod peers;

use peers::{ApplyResult, PeerCoordinator, PeerError, Version, MAX_PARTICIPANTS};

fn pair<T: Clone>(coordinator: &mut PeerCoordinator<T>, id: &str) {
    coordinator.open_invitation("AB12CD".into(), 100, 30_000).unwrap();
    coordinator.verify_invitation("AB12CD", id, 101).unwrap();
    coordinator.approve_device(id.into(), format!("Device {id}"), 102).unwrap();
}

#[test]
fn rejects_bad_expired_reused_codes_and_requires_approval() {
    let mut c = PeerCoordinator::<String>::new();
    c.open_invitation("QWERTY".into(), 10, 100).unwrap();
    assert_eq!(c.verify_invitation("XXXXX", "peer-a", 11), Err(PeerError::InvalidCode));
    assert_eq!(c.verify_invitation("QWERTY", "peer-a", 110), Err(PeerError::Expired));
    c.open_invitation("QWERTY".into(), 10, 100).unwrap();
    c.verify_invitation("QWERTY", "peer-a", 11).unwrap();
    assert!(c.approve_device("peer-b".into(), "Unverified".into(), 12).is_err());
    c.approve_device("peer-a".into(), "Verified phone".into(), 12).unwrap();
    assert_eq!(c.verify_invitation("QWERTY", "peer-c", 12), Err(PeerError::InvalidCode));
}

#[test]
fn supports_thirty_devices_and_rejects_thirty_first() {
    let mut c = PeerCoordinator::<String>::new();
    for i in 0..MAX_PARTICIPANTS { pair(&mut c, &format!("peer-{i}")); }
    assert_eq!(c.paired_devices().len(), 30);
    c.open_invitation("ZZ99XX".into(), 200, 30_000).unwrap();
    c.verify_invitation("ZZ99XX", "peer-30", 201).unwrap();
    assert_eq!(c.approve_device("peer-30".into(), "31st".into(), 202), Err(PeerError::Capacity));
}

#[test]
fn scoped_edits_reconnect_revocation_and_conflicts_are_explicit() {
    let mut c = PeerCoordinator::<&str>::new();
    pair(&mut c, "phone-a");
    c.select_day("2026-12-26".into(), Version { revision: 1, base_revision: 0, value: "origin" }).unwrap();
    let edit = Version { revision: 2, base_revision: 1, value: "peer edit" };
    assert_eq!(c.apply("phone-a", "2026-12-26", edit.clone()), Ok(ApplyResult::Applied(edit)));
    let concurrent = Version { revision: 2, base_revision: 1, value: "other local edit" };
    assert_eq!(c.apply("phone-a", "2026-12-26", concurrent.clone()), Ok(ApplyResult::Conflict {
        current: Version { revision: 2, base_revision: 1, value: "peer edit" }, proposed: concurrent,
    }));
    assert_eq!(c.apply("phone-a", "2026-12-27", Version { revision: 3, base_revision: 2, value: "private" }), Err(PeerError::NotSelected));
    c.unpair("phone-a").unwrap();
    assert_eq!(c.apply("phone-a", "2026-12-26", Version { revision: 3, base_revision: 2, value: "queued" }), Err(PeerError::Revoked));
}

#[test]
fn limits_bad_code_guesses() {
    let mut c = PeerCoordinator::<String>::new();
    c.open_invitation("CODE77".into(), 1, 100).unwrap();
    for _ in 0..4 { assert_eq!(c.verify_invitation("wrong!", "attacker", 2), Err(PeerError::InvalidCode)); }
    assert_eq!(c.verify_invitation("wrong!", "attacker", 2), Err(PeerError::AttemptsExceeded));
}
