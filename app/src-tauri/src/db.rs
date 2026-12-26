use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;

use crate::records::{
    validate_bundle, validate_day_record, validate_local_date, validate_rfc3339, validate_safe_id,
    validate_safe_text, validate_template_record, ChangeEvent, ChangeOrigin, DayPlanV1,
    DayRecordV1, DayRevisionEventV1, DeviceTrustRecord, ImportMode, ImportSummary, PlannerErrorV1,
    PortableBundleV1, Revision, TemplateRecordV1, APP_ID, BUNDLE_SCHEMA_VERSION, CONTRACT_VERSION,
    MAX_REASON_LEN, MAX_TITLE_LEN,
};

pub const DB_FILENAME: &str = "dayloom.sqlite3";

struct Migration {
    version: i64,
    name: &'static str,
    sql: &'static str,
}

const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "0001_init",
        sql: include_str!("../migrations/0001_init.sql"),
    },
    Migration {
        version: 2,
        name: "0002_device_trust_and_indexes",
        sql: include_str!("../migrations/0002_device_trust_and_indexes.sql"),
    },
];

pub type ChangeListener = Arc<dyn Fn(&ChangeEvent) + Send + Sync>;

pub struct Database {
    path: PathBuf,
    conn: Mutex<Connection>,
    listeners: RwLock<Vec<ChangeListener>>,
}

impl Database {
    /// Opens (or initializes) the Tier 1 SQLite database inside the application data directory.
    pub fn open_in_dir(app_data_dir: &Path) -> Result<Self, PlannerErrorV1> {
        fs::create_dir_all(app_data_dir).map_err(|e| {
            PlannerErrorV1::storage_unavailable(format!(
                "Failed to create app data directory '{}': {e}",
                app_data_dir.display()
            ))
        })?;
        Self::open(&app_data_dir.join(DB_FILENAME))
    }

    /// Opens (or initializes) the SQLite database at an explicit file path and runs pending migrations.
    pub fn open(db_path: &Path) -> Result<Self, PlannerErrorV1> {
        if let Some(parent) = db_path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).map_err(|e| {
                    PlannerErrorV1::storage_unavailable(format!(
                        "Failed to create database parent directory '{}': {e}",
                        parent.display()
                    ))
                })?;
            }
        }

        let mut conn = Connection::open(db_path).map_err(map_sqlite_err)?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
        )
        .map_err(map_sqlite_err)?;

        run_migrations(&mut conn)?;

        Ok(Self {
            path: db_path.to_path_buf(),
            conn: Mutex::new(conn),
            listeners: RwLock::new(Vec::new()),
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn subscribe(&self, listener: ChangeListener) -> Result<(), PlannerErrorV1> {
        let mut guard = self
            .listeners
            .write()
            .map_err(|_| PlannerErrorV1::internal("Event listener lock poisoned"))?;
        guard.push(listener);
        Ok(())
    }

    fn emit(&self, event: &ChangeEvent) {
        if let Ok(guard) = self.listeners.read() {
            for listener in guard.iter() {
                listener(event);
            }
        }
    }

    pub fn applied_migrations(&self) -> Result<Vec<(i64, String)>, PlannerErrorV1> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare("SELECT version, name FROM schema_migrations ORDER BY version ASC")
            .map_err(map_sqlite_err)?;
        let rows = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(map_sqlite_err)?;
        let mut result = Vec::new();
        for row in rows {
            result.push(row.map_err(map_sqlite_err)?);
        }
        Ok(result)
    }

    pub fn day_get(&self, date: &str) -> Result<Option<DayRecordV1>, PlannerErrorV1> {
        validate_local_date(date)?;
        let conn = self.lock_conn()?;
        let row: Option<(u32, i64, String)> = conn
            .query_row(
                "SELECT contract_version, revision, plan_json FROM days WHERE id = ?1",
                params![date],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
            .map_err(map_sqlite_err)?;

        match row {
            None => Ok(None),
            Some((contract_version, revision, plan_json)) => {
                let plan: DayPlanV1 = serde_json::from_str(&plan_json).map_err(|e| {
                    PlannerErrorV1::internal(format!("Stored day plan JSON is corrupt: {e}"))
                })?;
                Ok(Some(DayRecordV1 {
                    contract_version,
                    id: date.to_string(),
                    revision: revision.max(1) as Revision,
                    plan,
                }))
            }
        }
    }

    pub fn day_list(&self, limit: Option<usize>) -> Result<Vec<DayRecordV1>, PlannerErrorV1> {
        let effective_limit = limit.unwrap_or(366).min(3660) as i64;
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, contract_version, revision, plan_json
                 FROM days
                 ORDER BY id DESC
                 LIMIT ?1",
            )
            .map_err(map_sqlite_err)?;
        let rows = stmt
            .query_map(params![effective_limit], |row| {
                let id: String = row.get(0)?;
                let contract_version: u32 = row.get(1)?;
                let revision: i64 = row.get(2)?;
                let plan_json: String = row.get(3)?;
                Ok((id, contract_version, revision, plan_json))
            })
            .map_err(map_sqlite_err)?;

        let mut records = Vec::new();
        for row in rows {
            let (id, contract_version, revision, plan_json) = row.map_err(map_sqlite_err)?;
            let plan: DayPlanV1 = serde_json::from_str(&plan_json).map_err(|e| {
                PlannerErrorV1::internal(format!("Stored day plan JSON for '{id}' is corrupt: {e}"))
            })?;
            records.push(DayRecordV1 {
                contract_version,
                id,
                revision: revision.max(1) as Revision,
                plan,
            });
        }
        Ok(records)
    }

    pub fn day_save(
        &self,
        record: DayRecordV1,
        expected_revision: Option<Revision>,
        origin: ChangeOrigin,
    ) -> Result<DayRecordV1, PlannerErrorV1> {
        validate_day_record(&record)?;
        let plan_json = serde_json::to_string(&record.plan)
            .map_err(|e| PlannerErrorV1::internal(format!("Failed to serialize day plan: {e}")))?;

        let saved = {
            let mut conn = self.lock_conn()?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(map_sqlite_err)?;

            let current_rev: Option<i64> = tx
                .query_row(
                    "SELECT revision FROM days WHERE id = ?1",
                    params![&record.id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(map_sqlite_err)?;

            let new_revision: Revision = match (expected_revision, current_rev) {
                (None, None) => 1,
                (None, Some(actual)) => {
                    return Err(PlannerErrorV1::revision_conflict(
                        &record.id,
                        None,
                        Some(actual as Revision),
                    ));
                }
                (Some(exp), None) => {
                    return Err(PlannerErrorV1::revision_conflict(&record.id, Some(exp), None));
                }
                (Some(exp), Some(actual)) => {
                    if actual as Revision != exp {
                        return Err(PlannerErrorV1::revision_conflict(
                            &record.id,
                            Some(exp),
                            Some(actual as Revision),
                        ));
                    }
                    exp + 1
                }
            };

            tx.execute(
                "INSERT INTO days (id, contract_version, revision, time_zone, updated_at, plan_json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(id) DO UPDATE SET
                   contract_version = excluded.contract_version,
                   revision = excluded.revision,
                   time_zone = excluded.time_zone,
                   updated_at = excluded.updated_at,
                   plan_json = excluded.plan_json",
                params![
                    &record.id,
                    record.contract_version,
                    new_revision as i64,
                    &record.plan.time_zone,
                    &record.plan.updated_at,
                    &plan_json
                ],
            )
            .map_err(map_sqlite_err)?;

            tx.commit().map_err(map_sqlite_err)?;

            DayRecordV1 {
                contract_version: record.contract_version,
                id: record.id,
                revision: new_revision,
                plan: record.plan,
            }
        };

        self.emit(&ChangeEvent::DayRevision(DayRevisionEventV1 {
            contract_version: CONTRACT_VERSION,
            date: saved.id.clone(),
            revision: saved.revision,
            origin,
        }));

        Ok(saved)
    }

    pub fn day_delete(
        &self,
        date: &str,
        expected_revision: Revision,
        origin: ChangeOrigin,
    ) -> Result<(), PlannerErrorV1> {
        validate_local_date(date)?;
        {
            let mut conn = self.lock_conn()?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(map_sqlite_err)?;

            let current_rev: Option<i64> = tx
                .query_row(
                    "SELECT revision FROM days WHERE id = ?1",
                    params![date],
                    |row| row.get(0),
                )
                .optional()
                .map_err(map_sqlite_err)?;

            match current_rev {
                None => {
                    return Err(PlannerErrorV1::not_found(format!(
                        "Day record '{date}' not found"
                    )));
                }
                Some(actual) if actual as Revision != expected_revision => {
                    return Err(PlannerErrorV1::revision_conflict(
                        date,
                        Some(expected_revision),
                        Some(actual as Revision),
                    ));
                }
                Some(_) => {}
            }

            tx.execute(
                "DELETE FROM days WHERE id = ?1 AND revision = ?2",
                params![date, expected_revision as i64],
            )
            .map_err(map_sqlite_err)?;

            tx.commit().map_err(map_sqlite_err)?;
        }

        self.emit(&ChangeEvent::DayDeleted {
            contract_version: CONTRACT_VERSION,
            date: date.to_string(),
            revision: expected_revision,
            origin,
        });

        Ok(())
    }

    pub fn template_list(&self) -> Result<Vec<TemplateRecordV1>, PlannerErrorV1> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare("SELECT template_json FROM templates ORDER BY name ASC, id ASC")
            .map_err(map_sqlite_err)?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(map_sqlite_err)?;
        let mut templates = Vec::new();
        for row in rows {
            let json = row.map_err(map_sqlite_err)?;
            let tpl: TemplateRecordV1 = serde_json::from_str(&json).map_err(|e| {
                PlannerErrorV1::internal(format!("Stored template JSON is corrupt: {e}"))
            })?;
            templates.push(tpl);
        }
        Ok(templates)
    }

    pub fn template_save(
        &self,
        template: TemplateRecordV1,
    ) -> Result<TemplateRecordV1, PlannerErrorV1> {
        validate_template_record(&template)?;
        let json = serde_json::to_string(&template)
            .map_err(|e| PlannerErrorV1::internal(format!("Failed to serialize template: {e}")))?;

        {
            let mut conn = self.lock_conn()?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(map_sqlite_err)?;

            tx.execute(
                "INSERT INTO templates (id, contract_version, name, updated_at, template_json)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET
                   contract_version = excluded.contract_version,
                   name = excluded.name,
                   updated_at = excluded.updated_at,
                   template_json = excluded.template_json",
                params![
                    &template.id,
                    template.contract_version,
                    &template.name,
                    &template.updated_at,
                    &json
                ],
            )
            .map_err(map_sqlite_err)?;

            tx.commit().map_err(map_sqlite_err)?;
        }

        self.emit(&ChangeEvent::TemplateSaved {
            id: template.id.clone(),
            updated_at: template.updated_at.clone(),
        });

        Ok(template)
    }

    pub fn template_delete(&self, id: &str) -> Result<bool, PlannerErrorV1> {
        validate_safe_id(id, "template.id")?;
        let deleted = {
            let mut conn = self.lock_conn()?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(map_sqlite_err)?;
            let count = tx
                .execute("DELETE FROM templates WHERE id = ?1", params![id])
                .map_err(map_sqlite_err)?;
            tx.commit().map_err(map_sqlite_err)?;
            count > 0
        };

        if deleted {
            self.emit(&ChangeEvent::TemplateDeleted { id: id.to_string() });
        }
        Ok(deleted)
    }

    /// Exports all days and templates as a portable bundle.
    /// Deliberately excludes device credentials and `device_trust_state`.
    pub fn export_bundle(&self) -> Result<PortableBundleV1, PlannerErrorV1> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Deferred)
            .map_err(map_sqlite_err)?;

        let days = {
            let mut stmt = tx
                .prepare("SELECT id, contract_version, revision, plan_json FROM days ORDER BY id ASC")
                .map_err(map_sqlite_err)?;
            let rows = stmt
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, u32>(1)?,
                        row.get::<_, i64>(2)?,
                        row.get::<_, String>(3)?,
                    ))
                })
                .map_err(map_sqlite_err)?;
            let mut list = Vec::new();
            for row in rows {
                let (id, contract_version, revision, plan_json) = row.map_err(map_sqlite_err)?;
                let plan: DayPlanV1 = serde_json::from_str(&plan_json).map_err(|e| {
                    PlannerErrorV1::internal(format!("Stored day plan JSON for '{id}' is corrupt: {e}"))
                })?;
                list.push(DayRecordV1 {
                    contract_version,
                    id,
                    revision: revision.max(1) as Revision,
                    plan,
                });
            }
            list
        };

        let templates = {
            let mut stmt = tx
                .prepare("SELECT template_json FROM templates ORDER BY id ASC")
                .map_err(map_sqlite_err)?;
            let rows = stmt
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(map_sqlite_err)?;
            let mut list = Vec::new();
            for row in rows {
                let json = row.map_err(map_sqlite_err)?;
                let tpl: TemplateRecordV1 = serde_json::from_str(&json).map_err(|e| {
                    PlannerErrorV1::internal(format!("Stored template JSON is corrupt: {e}"))
                })?;
                list.push(tpl);
            }
            list
        };

        tx.commit().map_err(map_sqlite_err)?;

        let exported_at = OffsetDateTime::now_utc()
            .format(&Rfc3339)
            .map_err(|e| PlannerErrorV1::internal(format!("Failed to format timestamp: {e}")))?;

        Ok(PortableBundleV1 {
            schema_version: BUNDLE_SCHEMA_VERSION,
            app_id: APP_ID.to_string(),
            exported_at,
            days,
            templates,
        })
    }

    /// Atomically imports a validated portable bundle using either `Merge` or `Replace` semantics.
    /// If any record fails validation or a SQL error occurs, the entire transaction rolls back.
    pub fn import_bundle(
        &self,
        bundle: PortableBundleV1,
        mode: ImportMode,
        origin: ChangeOrigin,
    ) -> Result<ImportSummary, PlannerErrorV1> {
        validate_bundle(&bundle)?;

        let mut day_events: Vec<DayRevisionEventV1> = Vec::new();
        let mut days_imported = 0usize;
        let mut templates_imported = 0usize;

        {
            let mut conn = self.lock_conn()?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(map_sqlite_err)?;

            if mode == ImportMode::Replace {
                tx.execute("DELETE FROM days", []).map_err(map_sqlite_err)?;
                tx.execute("DELETE FROM templates", [])
                    .map_err(map_sqlite_err)?;
            }

            for day in &bundle.days {
                let plan_json = serde_json::to_string(&day.plan).map_err(|e| {
                    PlannerErrorV1::internal(format!("Failed to serialize day plan: {e}"))
                })?;

                let existing: Option<(i64, String)> = tx
                    .query_row(
                        "SELECT revision, updated_at FROM days WHERE id = ?1",
                        params![&day.id],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )
                    .optional()
                    .map_err(map_sqlite_err)?;

                let (should_write, new_rev) = match (mode, existing) {
                    (ImportMode::Replace, _) => (true, day.revision.max(1)),
                    (ImportMode::Merge, None) => (true, day.revision.max(1)),
                    (ImportMode::Merge, Some((cur_rev, cur_updated_at))) => {
                        let incoming_ts = validate_rfc3339(&day.plan.updated_at, "plan.updatedAt")?;
                        let existing_ts = validate_rfc3339(&cur_updated_at, "existing.updatedAt")?;
                        if incoming_ts >= existing_ts {
                            (true, (cur_rev.max(0) as Revision) + 1)
                        } else {
                            (false, cur_rev.max(1) as Revision)
                        }
                    }
                };

                if should_write {
                    tx.execute(
                        "INSERT INTO days (id, contract_version, revision, time_zone, updated_at, plan_json)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                         ON CONFLICT(id) DO UPDATE SET
                           contract_version = excluded.contract_version,
                           revision = excluded.revision,
                           time_zone = excluded.time_zone,
                           updated_at = excluded.updated_at,
                           plan_json = excluded.plan_json",
                        params![
                            &day.id,
                            day.contract_version,
                            new_rev as i64,
                            &day.plan.time_zone,
                            &day.plan.updated_at,
                            &plan_json
                        ],
                    )
                    .map_err(map_sqlite_err)?;
                    days_imported += 1;
                    day_events.push(DayRevisionEventV1 {
                        contract_version: CONTRACT_VERSION,
                        date: day.id.clone(),
                        revision: new_rev,
                        origin,
                    });
                }
            }

            for tpl in &bundle.templates {
                let tpl_json = serde_json::to_string(tpl).map_err(|e| {
                    PlannerErrorV1::internal(format!("Failed to serialize template: {e}"))
                })?;

                let existing_updated_at: Option<String> = tx
                    .query_row(
                        "SELECT updated_at FROM templates WHERE id = ?1",
                        params![&tpl.id],
                        |row| row.get(0),
                    )
                    .optional()
                    .map_err(map_sqlite_err)?;

                let should_write = match (mode, existing_updated_at) {
                    (ImportMode::Replace, _) | (ImportMode::Merge, None) => true,
                    (ImportMode::Merge, Some(cur_updated_at)) => {
                        let incoming_ts = validate_rfc3339(&tpl.updated_at, "template.updatedAt")?;
                        let existing_ts = validate_rfc3339(&cur_updated_at, "existing.updatedAt")?;
                        incoming_ts >= existing_ts
                    }
                };

                if should_write {
                    tx.execute(
                        "INSERT INTO templates (id, contract_version, name, updated_at, template_json)
                         VALUES (?1, ?2, ?3, ?4, ?5)
                         ON CONFLICT(id) DO UPDATE SET
                           contract_version = excluded.contract_version,
                           name = excluded.name,
                           updated_at = excluded.updated_at,
                           template_json = excluded.template_json",
                        params![
                            &tpl.id,
                            tpl.contract_version,
                            &tpl.name,
                            &tpl.updated_at,
                            &tpl_json
                        ],
                    )
                    .map_err(map_sqlite_err)?;
                    templates_imported += 1;
                }
            }

            tx.commit().map_err(map_sqlite_err)?;
        }

        for ev in day_events {
            self.emit(&ChangeEvent::DayRevision(ev));
        }

        let summary = ImportSummary {
            mode,
            days_imported,
            templates_imported,
        };
        self.emit(&ChangeEvent::BundleImported(summary.clone()));
        Ok(summary)
    }

    pub fn upsert_device_trust(&self, record: &DeviceTrustRecord) -> Result<(), PlannerErrorV1> {
        validate_safe_id(&record.device_id, "deviceTrust.deviceId")?;
        validate_safe_text(
            &record.display_name,
            "deviceTrust.displayName",
            MAX_TITLE_LEN,
            false,
        )?;
        validate_safe_text(
            &record.fingerprint,
            "deviceTrust.fingerprint",
            MAX_REASON_LEN,
            false,
        )?;
        validate_rfc3339(&record.paired_at, "deviceTrust.pairedAt")?;
        if let Some(revoked) = &record.revoked_at {
            validate_rfc3339(revoked, "deviceTrust.revokedAt")?;
        }

        let conn = self.lock_conn()?;
        conn.execute(
            "INSERT INTO device_trust_state (device_id, display_name, fingerprint, trusted, paired_at, revoked_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(device_id) DO UPDATE SET
               display_name = excluded.display_name,
               fingerprint = excluded.fingerprint,
               trusted = excluded.trusted,
               paired_at = excluded.paired_at,
               revoked_at = excluded.revoked_at",
            params![
                &record.device_id,
                &record.display_name,
                &record.fingerprint,
                if record.trusted { 1 } else { 0 },
                &record.paired_at,
                &record.revoked_at
            ],
        )
        .map_err(map_sqlite_err)?;
        Ok(())
    }

    pub fn list_device_trust(&self) -> Result<Vec<DeviceTrustRecord>, PlannerErrorV1> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT device_id, display_name, fingerprint, trusted, paired_at, revoked_at
                 FROM device_trust_state
                 ORDER BY paired_at ASC",
            )
            .map_err(map_sqlite_err)?;
        let rows = stmt
            .query_map([], |row| {
                let trusted_int: i64 = row.get(3)?;
                Ok(DeviceTrustRecord {
                    device_id: row.get(0)?,
                    display_name: row.get(1)?,
                    fingerprint: row.get(2)?,
                    trusted: trusted_int != 0,
                    paired_at: row.get(4)?,
                    revoked_at: row.get(5)?,
                })
            })
            .map_err(map_sqlite_err)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(map_sqlite_err)?);
        }
        Ok(out)
    }

    fn lock_conn(&self) -> Result<std::sync::MutexGuard<'_, Connection>, PlannerErrorV1> {
        self.conn
            .lock()
            .map_err(|_| PlannerErrorV1::internal("Database connection mutex poisoned"))
    }
}

fn run_migrations(conn: &mut Connection) -> Result<(), PlannerErrorV1> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY NOT NULL,
            name TEXT NOT NULL,
            applied_at TEXT NOT NULL
        );",
    )
    .map_err(map_sqlite_err)?;

    for migration in MIGRATIONS {
        let already_applied: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version = ?1)",
                params![migration.version],
                |row| row.get(0),
            )
            .map_err(map_sqlite_err)?;

        if already_applied {
            continue;
        }

        let applied_at = OffsetDateTime::now_utc()
            .format(&Rfc3339)
            .map_err(|e| PlannerErrorV1::internal(format!("Failed to format timestamp: {e}")))?;

        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(map_sqlite_err)?;
        tx.execute_batch(migration.sql).map_err(map_sqlite_err)?;
        tx.execute(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?1, ?2, ?3)",
            params![migration.version, migration.name, applied_at],
        )
        .map_err(map_sqlite_err)?;
        tx.commit().map_err(map_sqlite_err)?;
    }
    Ok(())
}

fn map_sqlite_err(err: rusqlite::Error) -> PlannerErrorV1 {
    PlannerErrorV1::storage_unavailable(format!("SQLite error: {err}"))
}
