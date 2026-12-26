use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use dayloom_lib::db::Database;
use dayloom_lib::records::{
    parse_bundle_json, parse_day_record_json, parse_template_record_json, BlockKind, BlockStatus,
    ChangeEvent, ChangeOrigin, CredentialStore, DayItemV1, DayPlanV1, DayPreferencesV1,
    DayRecordV1, DeviceTrustRecord, Importance, ImportMode, InMemoryCredentialStore,
    PlatformSecureStorage, PlannerErrorCode, PortableBundleV1, ScheduledBlockV1, TemplateRecordV1,
    UnscheduledItemV1, WorkKind, APP_ID, BUNDLE_SCHEMA_VERSION, CONTRACT_VERSION,
};
use rusqlite::Connection;

struct TempDir {
    path: PathBuf,
}

impl TempDir {
    fn new(prefix: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "dayloom_test_{prefix}_{}_{}",
            std::process::id(),
            nanos
        ));
        fs::create_dir_all(&path).unwrap();
        Self { path }
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn sample_prefs() -> DayPreferencesV1 {
    DayPreferencesV1 {
        day_start: "08:00".to_string(),
        day_end: "18:00".to_string(),
        high_energy_start: "09:00".to_string(),
        high_energy_end: "12:00".to_string(),
        meal_break_minutes: 45,
        break_minutes: 10,
        max_deep_work_blocks: 2,
        buffer_minutes: 10,
        protect_first_hour: false,
    }
}

fn sample_day(date: &str, updated_at: &str) -> DayRecordV1 {
    DayRecordV1 {
        contract_version: CONTRACT_VERSION,
        id: date.to_string(),
        revision: 1,
        plan: DayPlanV1 {
            date: date.to_string(),
            time_zone: "Asia/Dhaka".to_string(),
            preferences: sample_prefs(),
            items: vec![
                DayItemV1 {
                    id: "draft".to_string(),
                    title: "Finish the project outline".to_string(),
                    estimate_minutes: 60,
                    importance: Importance::Must,
                    kind: WorkKind::DeepFocus,
                    due_at: None,
                    do_today: true,
                    fixed_start: None,
                    fixed_end: None,
                },
                DayItemV1 {
                    id: "market".to_string(),
                    title: "Pick up groceries".to_string(),
                    estimate_minutes: 35,
                    importance: Importance::Should,
                    kind: WorkKind::Errand,
                    due_at: None,
                    do_today: true,
                    fixed_start: None,
                    fixed_end: None,
                },
            ],
            blocks: vec![
                ScheduledBlockV1 {
                    id: "block-draft".to_string(),
                    item_id: Some("draft".to_string()),
                    title: "Finish the project outline".to_string(),
                    kind: BlockKind::Task,
                    start: "09:00".to_string(),
                    end: "10:00".to_string(),
                    status: BlockStatus::Planned,
                    locked: false,
                    reason: "Important focused work placed in the high-energy window.".to_string(),
                    original_duration_minutes: None,
                    revised_duration_minutes: None,
                },
                ScheduledBlockV1 {
                    id: "break-1".to_string(),
                    item_id: None,
                    title: "Short reset".to_string(),
                    kind: BlockKind::Break,
                    start: "10:00".to_string(),
                    end: "10:10".to_string(),
                    status: BlockStatus::Planned,
                    locked: false,
                    reason: "A short recovery break follows focused work.".to_string(),
                    original_duration_minutes: None,
                    revised_duration_minutes: None,
                },
            ],
            unscheduled: vec![UnscheduledItemV1 {
                item_id: "market".to_string(),
                estimate_minutes: 35,
                reason: "Not placed in this small fixture.".to_string(),
            }],
            updated_at: updated_at.to_string(),
        },
    }
}

fn sample_template(id: &str, name: &str, updated_at: &str) -> TemplateRecordV1 {
    TemplateRecordV1 {
        contract_version: CONTRACT_VERSION,
        id: id.to_string(),
        name: name.to_string(),
        preferences: sample_prefs(),
        items: vec![DayItemV1 {
            id: "focus-1".to_string(),
            title: "Morning deep work".to_string(),
            estimate_minutes: 90,
            importance: Importance::Must,
            kind: WorkKind::DeepFocus,
            due_at: None,
            do_today: true,
            fixed_start: None,
            fixed_end: None,
        }],
        updated_at: updated_at.to_string(),
    }
}

#[test]
fn restart_persists_days_templates_and_migrations() {
    let dir = TempDir::new("restart");
    let app_data = dir.path.join("app_data");

    {
        let db = Database::open_in_dir(&app_data).unwrap();
        let migrations = db.applied_migrations().unwrap();
        assert_eq!(migrations.len(), 2);
        assert_eq!(migrations[0].0, 1);
        assert_eq!(migrations[1].0, 2);

        let saved = db
            .day_save(
                sample_day("2026-12-26", "2026-12-26T08:00:00+06:00"),
                None,
                ChangeOrigin::Local,
            )
            .unwrap();
        assert_eq!(saved.revision, 1);

        db.template_save(sample_template(
            "office-day",
            "Office Day",
            "2026-12-26T08:00:00Z",
        ))
        .unwrap();
    }

    // Reopen from same app data directory (simulates app restart)
    let reopened = Database::open_in_dir(&app_data).unwrap();
    let loaded = reopened.day_get("2026-12-26").unwrap().unwrap();
    assert_eq!(loaded.revision, 1);
    assert_eq!(loaded.plan.items.len(), 2);
    assert_eq!(loaded.plan.blocks.len(), 2);

    let templates = reopened.template_list().unwrap();
    assert_eq!(templates.len(), 1);
    assert_eq!(templates[0].id, "office-day");
}

#[test]
fn migration_upgrades_v1_database_without_losing_data() {
    let dir = TempDir::new("migrate_v1");
    let db_path = dir.path.join("dayloom.sqlite3");

    // Simulate an older v1 database before migration 0002 existed
    {
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch(include_str!("../migrations/0001_init.sql"))
            .unwrap();
        conn.execute_batch(
            "CREATE TABLE schema_migrations (
                version INTEGER PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                applied_at TEXT NOT NULL
            );
            INSERT INTO schema_migrations (version, name, applied_at)
            VALUES (1, '0001_init', '2026-12-25T00:00:00Z');",
        )
        .unwrap();

        let day = sample_day("2026-12-25", "2026-12-25T09:00:00Z");
        let plan_json = serde_json::to_string(&day.plan).unwrap();
        conn.execute(
            "INSERT INTO days (id, contract_version, revision, time_zone, updated_at, plan_json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            rusqlite::params![
                day.id,
                day.contract_version,
                day.revision as i64,
                day.plan.time_zone,
                day.plan.updated_at,
                plan_json
            ],
        )
        .unwrap();
    }

    let db = Database::open(&db_path).unwrap();
    let migrations = db.applied_migrations().unwrap();
    assert_eq!(migrations.len(), 2);
    assert_eq!(migrations[1].1, "0002_device_trust_and_indexes");

    let preserved = db.day_get("2026-12-25").unwrap().unwrap();
    assert_eq!(preserved.revision, 1);
    assert_eq!(preserved.plan.items[0].id, "draft");

    // Verify new v2 table works
    db.upsert_device_trust(&DeviceTrustRecord {
        device_id: "dev-1".to_string(),
        display_name: "Phone".to_string(),
        fingerprint: "sha256:abc".to_string(),
        trusted: true,
        paired_at: "2026-12-26T09:00:00Z".to_string(),
        revoked_at: None,
    })
    .unwrap();
    assert_eq!(db.list_device_trust().unwrap().len(), 1);
}

#[test]
fn stale_writes_and_deletes_fail_and_preserve_last_good_revision() {
    let dir = TempDir::new("stale");
    let db = Database::open_in_dir(&dir.path).unwrap();
    let events = Arc::new(Mutex::new(Vec::<ChangeEvent>::new()));
    let events_ref = Arc::clone(&events);
    db.subscribe(Arc::new(move |ev| {
        events_ref.lock().unwrap().push(ev.clone());
    }))
    .unwrap();

    let v1 = db
        .day_save(
            sample_day("2026-12-26", "2026-12-26T08:00:00Z"),
            None,
            ChangeOrigin::Local,
        )
        .unwrap();
    assert_eq!(v1.revision, 1);

    // Duplicate create with expected_revision = None must conflict
    let dup_err = db
        .day_save(
            sample_day("2026-12-26", "2026-12-26T08:05:00Z"),
            None,
            ChangeOrigin::Local,
        )
        .unwrap_err();
    assert_eq!(dup_err.code, PlannerErrorCode::RevisionConflict);

    // Advance to rev 2
    let mut updated = v1.clone();
    updated.plan.updated_at = "2026-12-26T09:00:00Z".to_string();
    let v2 = db
        .day_save(updated, Some(1), ChangeOrigin::Local)
        .unwrap();
    assert_eq!(v2.revision, 2);

    // Stale write with expected_revision = Some(1) must fail and preserve rev 2
    let mut stale = v1.clone();
    stale.plan.time_zone = "UTC".to_string();
    stale.plan.updated_at = "2026-12-26T10:00:00Z".to_string();
    let stale_err = db
        .day_save(stale, Some(1), ChangeOrigin::Peer)
        .unwrap_err();
    assert_eq!(stale_err.code, PlannerErrorCode::RevisionConflict);

    // Stale delete with expected_revision = 1 must fail
    let del_err = db
        .day_delete("2026-12-26", 1, ChangeOrigin::Local)
        .unwrap_err();
    assert_eq!(del_err.code, PlannerErrorCode::RevisionConflict);

    let current = db.day_get("2026-12-26").unwrap().unwrap();
    assert_eq!(current.revision, 2);
    assert_eq!(current.plan.time_zone, "Asia/Dhaka");

    // Only the 2 committed writes emitted events
    assert_eq!(events.lock().unwrap().len(), 2);
}

#[test]
fn failed_writes_and_bundle_rollback_preserve_last_good_revision() {
    let dir = TempDir::new("rollback");
    let db = Database::open_in_dir(&dir.path).unwrap();
    let events = Arc::new(Mutex::new(Vec::<ChangeEvent>::new()));
    let events_ref = Arc::clone(&events);
    db.subscribe(Arc::new(move |ev| {
        events_ref.lock().unwrap().push(ev.clone());
    }))
    .unwrap();

    db.day_save(
        sample_day("2026-12-26", "2026-12-26T08:00:00Z"),
        None,
        ChangeOrigin::Local,
    )
    .unwrap();

    // Invalid write: overlapping blocks
    let mut bad_day = sample_day("2026-12-26", "2026-12-26T09:00:00Z");
    bad_day.plan.blocks[1].start = "09:30".to_string(); // overlaps 09:00-10:00
    let err = db
        .day_save(bad_day, Some(1), ChangeOrigin::Local)
        .unwrap_err();
    assert_eq!(err.code, PlannerErrorCode::InvalidInput);
    assert_eq!(db.day_get("2026-12-26").unwrap().unwrap().revision, 1);

    // Bundle Replace with 1 valid day and 1 invalid day must roll back completely
    let valid_new = sample_day("2026-12-27", "2026-12-27T08:00:00Z");
    let mut invalid_day = sample_day("2026-12-28", "2026-12-28T08:00:00Z");
    invalid_day.plan.date = "2026-12-29".to_string(); // id != plan.date

    let bad_bundle = PortableBundleV1 {
        schema_version: BUNDLE_SCHEMA_VERSION,
        app_id: APP_ID.to_string(),
        exported_at: "2026-12-28T10:00:00Z".to_string(),
        days: vec![valid_new, invalid_day],
        templates: vec![sample_template("tpl-1", "Errands", "2026-12-28T10:00:00Z")],
    };

    let bundle_err = db
        .import_bundle(bad_bundle, ImportMode::Replace, ChangeOrigin::Local)
        .unwrap_err();
    assert_eq!(bundle_err.code, PlannerErrorCode::InvalidInput);

    // Original day 2026-12-26 is still intact, 2026-12-27 was rolled back, no template added
    assert_eq!(db.day_get("2026-12-26").unwrap().unwrap().revision, 1);
    assert!(db.day_get("2026-12-27").unwrap().is_none());
    assert!(db.template_list().unwrap().is_empty());
    assert_eq!(events.lock().unwrap().len(), 1);
}

#[test]
fn corrupt_input_is_rejected() {
    assert_eq!(
        parse_day_record_json("{not json").unwrap_err().code,
        PlannerErrorCode::InvalidInput
    );

    // Unknown field (e.g. credential injection)
    let day_json = serde_json::to_string(&sample_day("2026-12-26", "2026-12-26T08:00:00Z")).unwrap();
    let injected = day_json.replacen("{", r#"{"credentials":"secret","#, 1);
    assert_eq!(
        parse_day_record_json(&injected).unwrap_err().code,
        PlannerErrorCode::InvalidInput
    );

    // Invalid calendar date (Feb 30)
    let bad_date = day_json.replace("2026-12-26", "2026-02-30");
    assert_eq!(
        parse_day_record_json(&bad_date).unwrap_err().code,
        PlannerErrorCode::InvalidInput
    );

    // Invalid template JSON (empty name)
    let bad_tpl = serde_json::to_string(&sample_template("t1", "   ", "2026-12-26T08:00:00Z")).unwrap();
    assert_eq!(
        parse_template_record_json(&bad_tpl).unwrap_err().code,
        PlannerErrorCode::InvalidInput
    );

    // Invalid bundle appId
    let bad_bundle = PortableBundleV1 {
        schema_version: BUNDLE_SCHEMA_VERSION,
        app_id: "other-app".to_string(),
        exported_at: "2026-12-26T08:00:00Z".to_string(),
        days: vec![],
        templates: vec![],
    };
    let bad_bundle_json = serde_json::to_string(&bad_bundle).unwrap();
    assert_eq!(
        parse_bundle_json(&bad_bundle_json).unwrap_err().code,
        PlannerErrorCode::InvalidInput
    );
}

#[test]
fn merge_and_replace_bundle_imports() {
    let dir = TempDir::new("bundle_modes");
    let db = Database::open_in_dir(&dir.path).unwrap();

    db.day_save(
        sample_day("2026-12-25", "2026-12-25T12:00:00Z"),
        None,
        ChangeOrigin::Local,
    )
    .unwrap();
    db.day_save(
        sample_day("2026-12-26", "2026-12-26T10:00:00Z"),
        None,
        ChangeOrigin::Local,
    )
    .unwrap();
    db.template_save(sample_template("t-old", "Old Template", "2026-12-25T10:00:00Z"))
        .unwrap();

    // Merge: 2026-12-25 has older updatedAt (ignored), 2026-12-26 has newer updatedAt (updated, rev -> 2), 2026-12-27 is new (added)
    let mut newer_26 = sample_day("2026-12-26", "2026-12-26T15:00:00Z");
    newer_26.plan.time_zone = "Europe/London".to_string();
    let merge_bundle = PortableBundleV1 {
        schema_version: BUNDLE_SCHEMA_VERSION,
        app_id: APP_ID.to_string(),
        exported_at: "2026-12-27T08:00:00Z".to_string(),
        days: vec![
            sample_day("2026-12-25", "2026-12-25T08:00:00Z"),
            newer_26,
            sample_day("2026-12-27", "2026-12-27T08:00:00Z"),
        ],
        templates: vec![sample_template("t-new", "Errand Saturday", "2026-12-27T08:00:00Z")],
    };

    let merge_summary = db
        .import_bundle(merge_bundle, ImportMode::Merge, ChangeOrigin::Peer)
        .unwrap();
    assert_eq!(merge_summary.days_imported, 2);
    assert_eq!(merge_summary.templates_imported, 1);

    assert_eq!(db.day_get("2026-12-25").unwrap().unwrap().revision, 1);
    let d26 = db.day_get("2026-12-26").unwrap().unwrap();
    assert_eq!(d26.revision, 2);
    assert_eq!(d26.plan.time_zone, "Europe/London");
    assert!(db.day_get("2026-12-27").unwrap().is_some());
    assert_eq!(db.template_list().unwrap().len(), 2);

    // Replace: wipes previous days & templates, keeps only bundle contents
    let replace_bundle = PortableBundleV1 {
        schema_version: BUNDLE_SCHEMA_VERSION,
        app_id: APP_ID.to_string(),
        exported_at: "2026-12-28T08:00:00Z".to_string(),
        days: vec![sample_day("2026-12-28", "2026-12-28T08:00:00Z")],
        templates: vec![],
    };
    let replace_summary = db
        .import_bundle(replace_bundle, ImportMode::Replace, ChangeOrigin::Local)
        .unwrap();
    assert_eq!(replace_summary.days_imported, 1);
    assert_eq!(replace_summary.templates_imported, 0);

    let all_days = db.day_list(None).unwrap();
    assert_eq!(all_days.len(), 1);
    assert_eq!(all_days[0].id, "2026-12-28");
    assert!(db.template_list().unwrap().is_empty());
}

#[test]
fn sql_metacharacters_are_safely_stored_and_retrieved() {
    let dir = TempDir::new("sql_meta");
    let db = Database::open_in_dir(&dir.path).unwrap();

    let payload = "'; DROP TABLE days; -- \" OR 1=1 -- %_\\ \u{1F5D3}";
    let mut day = sample_day("2026-12-26", "2026-12-26T08:00:00Z");
    day.plan.items[0].title = payload.to_string();
    day.plan.blocks[0].title = payload.to_string();
    day.plan.blocks[0].reason = payload.to_string();

    db.day_save(day, None, ChangeOrigin::Local).unwrap();
    db.template_save(sample_template(
        "tpl'; DROP TABLE templates; --",
        payload,
        "2026-12-26T08:00:00Z",
    ))
    .unwrap();

    let loaded = db.day_get("2026-12-26").unwrap().unwrap();
    assert_eq!(loaded.plan.items[0].title, payload);
    assert_eq!(loaded.plan.blocks[0].reason, payload);

    let templates = db.template_list().unwrap();
    assert_eq!(templates.len(), 1);
    assert_eq!(templates[0].name, payload);
}

#[test]
fn bundles_exclude_credentials_and_device_trust_state() {
    let dir = TempDir::new("credentials_and_trust");
    let db = Database::open_in_dir(&dir.path).unwrap();

    // PlatformSecureStorage refuses uninitialized OS keychain rather than falling back to SQLite
    let platform_store = PlatformSecureStorage;
    assert_eq!(
        platform_store
            .set_secret("device_identity_key", "super-secret-key")
            .unwrap_err()
            .code,
        PlannerErrorCode::PlatformUnavailable
    );

    // Store secret in CredentialStore abstraction (never in SQLite)
    let creds = InMemoryCredentialStore::new();
    creds
        .set_secret("device_identity_key", "ed25519-private-secret-999")
        .unwrap();
    assert_eq!(
        creds.get_secret("device_identity_key").unwrap().as_deref(),
        Some("ed25519-private-secret-999")
    );

    // Store device trust state in SQLite
    db.upsert_device_trust(&DeviceTrustRecord {
        device_id: "peer-device-42".to_string(),
        display_name: "Flatmate Tablet".to_string(),
        fingerprint: "sha256:deadbeefcafebabe".to_string(),
        trusted: true,
        paired_at: "2026-12-26T08:30:00Z".to_string(),
        revoked_at: None,
    })
    .unwrap();

    db.day_save(
        sample_day("2026-12-26", "2026-12-26T08:00:00Z"),
        None,
        ChangeOrigin::Local,
    )
    .unwrap();

    let bundle = db.export_bundle().unwrap();
    let json = serde_json::to_string(&bundle).unwrap();

    assert!(!json.contains("peer-device-42"));
    assert!(!json.contains("Flatmate Tablet"));
    assert!(!json.contains("deadbeefcafebabe"));
    assert!(!json.contains("ed25519-private-secret-999"));
    assert!(!json.contains("device_identity_key"));

    // Replace import must NOT wipe local device trust state
    let empty_bundle = PortableBundleV1 {
        schema_version: BUNDLE_SCHEMA_VERSION,
        app_id: APP_ID.to_string(),
        exported_at: "2026-12-26T09:00:00Z".to_string(),
        days: vec![],
        templates: vec![],
    };
    db.import_bundle(empty_bundle, ImportMode::Replace, ChangeOrigin::Local)
        .unwrap();
    assert_eq!(db.list_device_trust().unwrap().len(), 1);
}
