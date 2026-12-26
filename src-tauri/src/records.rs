use std::collections::{BTreeMap, HashSet};
use std::fmt;
use std::sync::RwLock;

use serde::{Deserialize, Serialize};
use time::format_description::well_known::Rfc3339;
use time::{Date, OffsetDateTime};

/// Wire contract version matching `app/src/contracts.ts`.
pub const CONTRACT_VERSION: u32 = 1;
/// Portable bundle schema version.
pub const BUNDLE_SCHEMA_VERSION: u32 = 1;
/// Application identifier embedded in portable bundles.
pub const APP_ID: &str = "dayloom";

/// Maximum serialized size for a single day or template JSON payload (2 MiB).
pub const MAX_RECORD_JSON_BYTES: usize = 2 * 1024 * 1024;
/// Maximum serialized size for a portable bundle JSON payload (16 MiB).
pub const MAX_BUNDLE_JSON_BYTES: usize = 16 * 1024 * 1024;

pub const MAX_ID_LEN: usize = 128;
pub const MAX_TITLE_LEN: usize = 500;
pub const MAX_REASON_LEN: usize = 1000;
pub const MAX_TIMEZONE_LEN: usize = 128;
pub const MAX_ITEMS_PER_DAY: usize = 500;
pub const MAX_BLOCKS_PER_DAY: usize = 1000;
pub const MAX_BUNDLE_DAYS: usize = 3660;
pub const MAX_BUNDLE_TEMPLATES: usize = 500;

pub type LocalDate = String;
pub type LocalTime = String;
pub type Revision = u64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Importance {
    Must,
    Should,
    Could,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum WorkKind {
    DeepFocus,
    Light,
    Errand,
    Call,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BlockKind {
    Task,
    Appointment,
    Break,
    Buffer,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BlockStatus {
    Planned,
    InProgress,
    Done,
    Missed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DayPreferencesV1 {
    pub day_start: LocalTime,
    pub day_end: LocalTime,
    pub high_energy_start: LocalTime,
    pub high_energy_end: LocalTime,
    pub meal_break_minutes: u32,
    pub break_minutes: u32,
    pub max_deep_work_blocks: u32,
    pub buffer_minutes: u32,
    pub protect_first_hour: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DayItemV1 {
    pub id: String,
    pub title: String,
    pub estimate_minutes: u32,
    pub importance: Importance,
    pub kind: WorkKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub due_at: Option<LocalTime>,
    pub do_today: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fixed_start: Option<LocalTime>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fixed_end: Option<LocalTime>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScheduledBlockV1 {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item_id: Option<String>,
    pub title: String,
    pub kind: BlockKind,
    pub start: LocalTime,
    pub end: LocalTime,
    pub status: BlockStatus,
    pub locked: bool,
    pub reason: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub original_duration_minutes: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revised_duration_minutes: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UnscheduledItemV1 {
    pub item_id: String,
    pub estimate_minutes: u32,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DayPlanV1 {
    pub date: LocalDate,
    pub time_zone: String,
    pub preferences: DayPreferencesV1,
    pub items: Vec<DayItemV1>,
    pub blocks: Vec<ScheduledBlockV1>,
    pub unscheduled: Vec<UnscheduledItemV1>,
    pub updated_at: String,
}

/// Durable snapshot with optimistic concurrency for SQLite and peer replication.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DayRecordV1 {
    pub contract_version: u32,
    pub id: LocalDate,
    pub revision: Revision,
    pub plan: DayPlanV1,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TemplateRecordV1 {
    pub contract_version: u32,
    pub id: String,
    pub name: String,
    pub preferences: DayPreferencesV1,
    pub items: Vec<DayItemV1>,
    pub updated_at: String,
}

/// Portable backup/import bundle. Deliberately excludes credentials and device trust state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PortableBundleV1 {
    pub schema_version: u32,
    pub app_id: String,
    pub exported_at: String,
    pub days: Vec<DayRecordV1>,
    pub templates: Vec<TemplateRecordV1>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ImportMode {
    Merge,
    Replace,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub mode: ImportMode,
    pub days_imported: usize,
    pub templates_imported: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum PlannerErrorCode {
    InvalidInput,
    NotFound,
    RevisionConflict,
    StorageUnavailable,
    PermissionDenied,
    PlatformUnavailable,
    Internal,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ErrorDetailValue {
    String(String),
    Number(i64),
    Bool(bool),
    Null,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannerErrorV1 {
    pub contract_version: u32,
    pub code: PlannerErrorCode,
    pub message: String,
    pub retryable: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub details: Option<BTreeMap<String, ErrorDetailValue>>,
}

impl PlannerErrorV1 {
    pub fn invalid_input(message: impl Into<String>) -> Self {
        Self {
            contract_version: CONTRACT_VERSION,
            code: PlannerErrorCode::InvalidInput,
            message: message.into(),
            retryable: false,
            details: None,
        }
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self {
            contract_version: CONTRACT_VERSION,
            code: PlannerErrorCode::NotFound,
            message: message.into(),
            retryable: false,
            details: None,
        }
    }

    pub fn revision_conflict(
        date: &str,
        expected: Option<Revision>,
        actual: Option<Revision>,
    ) -> Self {
        let mut details = BTreeMap::new();
        details.insert("date".to_string(), ErrorDetailValue::String(date.to_string()));
        details.insert(
            "expectedRevision".to_string(),
            expected
                .map(|v| ErrorDetailValue::Number(v as i64))
                .unwrap_or(ErrorDetailValue::Null),
        );
        details.insert(
            "actualRevision".to_string(),
            actual
                .map(|v| ErrorDetailValue::Number(v as i64))
                .unwrap_or(ErrorDetailValue::Null),
        );
        Self {
            contract_version: CONTRACT_VERSION,
            code: PlannerErrorCode::RevisionConflict,
            message: format!("Revision conflict for day {date}"),
            retryable: true,
            details: Some(details),
        }
    }

    pub fn storage_unavailable(message: impl Into<String>) -> Self {
        Self {
            contract_version: CONTRACT_VERSION,
            code: PlannerErrorCode::StorageUnavailable,
            message: message.into(),
            retryable: true,
            details: None,
        }
    }

    pub fn platform_unavailable(message: impl Into<String>) -> Self {
        Self {
            contract_version: CONTRACT_VERSION,
            code: PlannerErrorCode::PlatformUnavailable,
            message: message.into(),
            retryable: false,
            details: None,
        }
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self {
            contract_version: CONTRACT_VERSION,
            code: PlannerErrorCode::Internal,
            message: message.into(),
            retryable: false,
            details: None,
        }
    }
}

impl fmt::Display for PlannerErrorV1 {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}: {}", self.code, self.message)
    }
}

impl std::error::Error for PlannerErrorV1 {}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ChangeOrigin {
    Local,
    Peer,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayRevisionEventV1 {
    pub contract_version: u32,
    pub date: LocalDate,
    pub revision: Revision,
    pub origin: ChangeOrigin,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ChangeEvent {
    DayRevision(DayRevisionEventV1),
    DayDeleted {
        contract_version: u32,
        date: LocalDate,
        revision: Revision,
        origin: ChangeOrigin,
    },
    TemplateSaved {
        id: String,
        updated_at: String,
    },
    TemplateDeleted {
        id: String,
    },
    BundleImported(ImportSummary),
}

/// Device pairing trust metadata stored locally in SQLite, excluded from portable bundles.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceTrustRecord {
    pub device_id: String,
    pub display_name: String,
    pub fingerprint: String,
    pub trusted: bool,
    pub paired_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revoked_at: Option<String>,
}

/// Platform secure storage abstraction for private device credentials (keys, pairing secrets).
/// Credentials never live in SQLite plan tables or portable bundles.
pub trait CredentialStore: Send + Sync {
    fn get_secret(&self, key: &str) -> Result<Option<String>, PlannerErrorV1>;
    fn set_secret(&self, key: &str, value: &str) -> Result<(), PlannerErrorV1>;
    fn delete_secret(&self, key: &str) -> Result<bool, PlannerErrorV1>;
}

/// Default platform secure storage adapter hook when no OS keychain bridge is registered yet.
#[derive(Debug, Default)]
pub struct PlatformSecureStorage;

impl CredentialStore for PlatformSecureStorage {
    fn get_secret(&self, key: &str) -> Result<Option<String>, PlannerErrorV1> {
        validate_safe_id(key, "credentialKey")?;
        Err(PlannerErrorV1::platform_unavailable(
            "OS secure storage bridge is not initialized on this target",
        ))
    }

    fn set_secret(&self, key: &str, value: &str) -> Result<(), PlannerErrorV1> {
        validate_safe_id(key, "credentialKey")?;
        validate_safe_text(value, "credentialValue", MAX_REASON_LEN, false)?;
        Err(PlannerErrorV1::platform_unavailable(
            "OS secure storage bridge is not initialized on this target",
        ))
    }

    fn delete_secret(&self, key: &str) -> Result<bool, PlannerErrorV1> {
        validate_safe_id(key, "credentialKey")?;
        Err(PlannerErrorV1::platform_unavailable(
            "OS secure storage bridge is not initialized on this target",
        ))
    }
}

/// In-memory credential store for tests and ephemeral non-persistent contexts.
#[derive(Debug, Default)]
pub struct InMemoryCredentialStore {
    secrets: RwLock<BTreeMap<String, String>>,
}

impl InMemoryCredentialStore {
    pub fn new() -> Self {
        Self::default()
    }
}

impl CredentialStore for InMemoryCredentialStore {
    fn get_secret(&self, key: &str) -> Result<Option<String>, PlannerErrorV1> {
        validate_safe_id(key, "credentialKey")?;
        let guard = self
            .secrets
            .read()
            .map_err(|_| PlannerErrorV1::internal("Credential store lock poisoned"))?;
        Ok(guard.get(key).cloned())
    }

    fn set_secret(&self, key: &str, value: &str) -> Result<(), PlannerErrorV1> {
        validate_safe_id(key, "credentialKey")?;
        validate_safe_text(value, "credentialValue", MAX_REASON_LEN, false)?;
        let mut guard = self
            .secrets
            .write()
            .map_err(|_| PlannerErrorV1::internal("Credential store lock poisoned"))?;
        guard.insert(key.to_string(), value.to_string());
        Ok(())
    }

    fn delete_secret(&self, key: &str) -> Result<bool, PlannerErrorV1> {
        validate_safe_id(key, "credentialKey")?;
        let mut guard = self
            .secrets
            .write()
            .map_err(|_| PlannerErrorV1::internal("Credential store lock poisoned"))?;
        Ok(guard.remove(key).is_some())
    }
}

pub fn validate_local_date(value: &str) -> Result<Date, PlannerErrorV1> {
    if value.len() != 10 {
        return Err(PlannerErrorV1::invalid_input(format!(
            "Invalid local date '{value}': expected YYYY-MM-DD"
        )));
    }
    let fmt = time::macros::format_description!("[year]-[month]-[day]");
    Date::parse(value, &fmt).map_err(|_| {
        PlannerErrorV1::invalid_input(format!(
            "Invalid local date '{value}': expected valid calendar YYYY-MM-DD"
        ))
    })
}

pub fn validate_local_time(value: &str, field: &str) -> Result<u16, PlannerErrorV1> {
    let bytes = value.as_bytes();
    if bytes.len() != 5 || bytes[2] != b':' {
        return Err(PlannerErrorV1::invalid_input(format!(
            "Invalid time for {field}: '{value}' (expected HH:mm)"
        )));
    }
    let hour: u16 = value[0..2].parse().map_err(|_| {
        PlannerErrorV1::invalid_input(format!("Invalid hour for {field}: '{value}'"))
    })?;
    let minute: u16 = value[3..5].parse().map_err(|_| {
        PlannerErrorV1::invalid_input(format!("Invalid minute for {field}: '{value}'"))
    })?;
    if hour > 23 || minute > 59 {
        return Err(PlannerErrorV1::invalid_input(format!(
            "Out-of-range time for {field}: '{value}'"
        )));
    }
    Ok(hour * 60 + minute)
}

pub fn validate_rfc3339(value: &str, field: &str) -> Result<OffsetDateTime, PlannerErrorV1> {
    OffsetDateTime::parse(value, &Rfc3339).map_err(|_| {
        PlannerErrorV1::invalid_input(format!(
            "Invalid RFC 3339 timestamp for {field}: '{value}'"
        ))
    })
}

pub fn validate_safe_id(value: &str, field: &str) -> Result<(), PlannerErrorV1> {
    if value.is_empty() || value.len() > MAX_ID_LEN {
        return Err(PlannerErrorV1::invalid_input(format!(
            "{field} must be between 1 and {MAX_ID_LEN} bytes"
        )));
    }
    if value.trim() != value || value.chars().any(|c| c.is_control()) {
        return Err(PlannerErrorV1::invalid_input(format!(
            "{field} contains disallowed control characters or surrounding whitespace"
        )));
    }
    Ok(())
}

pub fn validate_safe_text(
    value: &str,
    field: &str,
    max_len: usize,
    allow_empty: bool,
) -> Result<(), PlannerErrorV1> {
    if !allow_empty && value.trim().is_empty() {
        return Err(PlannerErrorV1::invalid_input(format!(
            "{field} must not be empty"
        )));
    }
    if value.len() > max_len {
        return Err(PlannerErrorV1::invalid_input(format!(
            "{field} exceeds maximum length of {max_len} bytes"
        )));
    }
    if value.contains('\0') {
        return Err(PlannerErrorV1::invalid_input(format!(
            "{field} must not contain null bytes"
        )));
    }
    Ok(())
}

pub fn validate_preferences(prefs: &DayPreferencesV1) -> Result<(), PlannerErrorV1> {
    let day_start = validate_local_time(&prefs.day_start, "preferences.dayStart")?;
    let day_end = validate_local_time(&prefs.day_end, "preferences.dayEnd")?;
    if day_start >= day_end {
        return Err(PlannerErrorV1::invalid_input(
            "preferences.dayStart must be earlier than preferences.dayEnd",
        ));
    }
    let high_start = validate_local_time(&prefs.high_energy_start, "preferences.highEnergyStart")?;
    let high_end = validate_local_time(&prefs.high_energy_end, "preferences.highEnergyEnd")?;
    if high_start >= high_end {
        return Err(PlannerErrorV1::invalid_input(
            "preferences.highEnergyStart must be earlier than preferences.highEnergyEnd",
        ));
    }
    if prefs.meal_break_minutes > 240 {
        return Err(PlannerErrorV1::invalid_input(
            "preferences.mealBreakMinutes cannot exceed 240",
        ));
    }
    if prefs.break_minutes > 120 {
        return Err(PlannerErrorV1::invalid_input(
            "preferences.breakMinutes cannot exceed 120",
        ));
    }
    if prefs.max_deep_work_blocks == 0 || prefs.max_deep_work_blocks > 24 {
        return Err(PlannerErrorV1::invalid_input(
            "preferences.maxDeepWorkBlocks must be between 1 and 24",
        ));
    }
    if prefs.buffer_minutes > 120 {
        return Err(PlannerErrorV1::invalid_input(
            "preferences.bufferMinutes cannot exceed 120",
        ));
    }
    Ok(())
}

fn validate_items(items: &[DayItemV1]) -> Result<(), PlannerErrorV1> {
    if items.len() > MAX_ITEMS_PER_DAY {
        return Err(PlannerErrorV1::invalid_input(format!(
            "Too many items: max {MAX_ITEMS_PER_DAY}"
        )));
    }
    let mut seen_ids = HashSet::with_capacity(items.len());
    for item in items {
        validate_safe_id(&item.id, "item.id")?;
        if !seen_ids.insert(item.id.as_str()) {
            return Err(PlannerErrorV1::invalid_input(format!(
                "Duplicate item id '{}'",
                item.id
            )));
        }
        validate_safe_text(&item.title, "item.title", MAX_TITLE_LEN, false)?;
        if item.estimate_minutes == 0 || item.estimate_minutes > 1440 {
            return Err(PlannerErrorV1::invalid_input(format!(
                "Item '{}' estimateMinutes must be between 1 and 1440",
                item.id
            )));
        }
        if let Some(due_at) = &item.due_at {
            validate_local_time(due_at, "item.dueAt")?;
        }
        match (&item.fixed_start, &item.fixed_end) {
            (Some(s), Some(e)) => {
                let start_min = validate_local_time(s, "item.fixedStart")?;
                let end_min = validate_local_time(e, "item.fixedEnd")?;
                if start_min >= end_min {
                    return Err(PlannerErrorV1::invalid_input(format!(
                        "Item '{}' fixedStart must be earlier than fixedEnd",
                        item.id
                    )));
                }
            }
            (None, None) => {}
            _ => {
                return Err(PlannerErrorV1::invalid_input(format!(
                    "Item '{}' must specify both fixedStart and fixedEnd or neither",
                    item.id
                )));
            }
        }
    }
    Ok(())
}

fn validate_blocks(blocks: &[ScheduledBlockV1]) -> Result<(), PlannerErrorV1> {
    if blocks.len() > MAX_BLOCKS_PER_DAY {
        return Err(PlannerErrorV1::invalid_input(format!(
            "Too many blocks: max {MAX_BLOCKS_PER_DAY}"
        )));
    }
    let mut seen_ids = HashSet::with_capacity(blocks.len());
    let mut intervals: Vec<(u16, u16, &str)> = Vec::with_capacity(blocks.len());
    for block in blocks {
        validate_safe_id(&block.id, "block.id")?;
        if !seen_ids.insert(block.id.as_str()) {
            return Err(PlannerErrorV1::invalid_input(format!(
                "Duplicate block id '{}'",
                block.id
            )));
        }
        if let Some(item_id) = &block.item_id {
            validate_safe_id(item_id, "block.itemId")?;
        }
        validate_safe_text(&block.title, "block.title", MAX_TITLE_LEN, false)?;
        validate_safe_text(&block.reason, "block.reason", MAX_REASON_LEN, false)?;
        let start = validate_local_time(&block.start, "block.start")?;
        let end = validate_local_time(&block.end, "block.end")?;
        if start >= end {
            return Err(PlannerErrorV1::invalid_input(format!(
                "Block '{}' start must be earlier than end",
                block.id
            )));
        }
        intervals.push((start, end, block.id.as_str()));
    }

    intervals.sort_by_key(|(s, e, _)| (*s, *e));
    for pair in intervals.windows(2) {
        let (_, prev_end, prev_id) = pair[0];
        let (next_start, _, next_id) = pair[1];
        if next_start < prev_end {
            return Err(PlannerErrorV1::invalid_input(format!(
                "Overlapping blocks '{prev_id}' and '{next_id}'"
            )));
        }
    }
    Ok(())
}

pub fn validate_day_record(record: &DayRecordV1) -> Result<(), PlannerErrorV1> {
    if record.contract_version != CONTRACT_VERSION {
        return Err(PlannerErrorV1::invalid_input(format!(
            "Unsupported contractVersion: {}",
            record.contract_version
        )));
    }
    if record.revision == 0 {
        return Err(PlannerErrorV1::invalid_input(
            "revision must be at least 1",
        ));
    }
    validate_local_date(&record.id)?;
    validate_local_date(&record.plan.date)?;
    if record.id != record.plan.date {
        return Err(PlannerErrorV1::invalid_input(
            "DayRecordV1.id must match DayRecordV1.plan.date",
        ));
    }
    validate_safe_text(
        &record.plan.time_zone,
        "plan.timeZone",
        MAX_TIMEZONE_LEN,
        false,
    )?;
    validate_rfc3339(&record.plan.updated_at, "plan.updatedAt")?;
    validate_preferences(&record.plan.preferences)?;
    validate_items(&record.plan.items)?;
    validate_blocks(&record.plan.blocks)?;

    for item in &record.plan.unscheduled {
        validate_safe_id(&item.item_id, "unscheduled.itemId")?;
        if item.estimate_minutes == 0 || item.estimate_minutes > 1440 {
            return Err(PlannerErrorV1::invalid_input(format!(
                "Unscheduled item '{}' estimateMinutes must be between 1 and 1440",
                item.item_id
            )));
        }
        validate_safe_text(&item.reason, "unscheduled.reason", MAX_REASON_LEN, false)?;
    }

    let serialized_len = serde_json::to_vec(record)
        .map_err(|e| PlannerErrorV1::internal(format!("Failed to serialize day record: {e}")))?
        .len();
    if serialized_len > MAX_RECORD_JSON_BYTES {
        return Err(PlannerErrorV1::invalid_input(format!(
            "Day record exceeds maximum payload size of {MAX_RECORD_JSON_BYTES} bytes"
        )));
    }
    Ok(())
}

pub fn validate_template_record(template: &TemplateRecordV1) -> Result<(), PlannerErrorV1> {
    if template.contract_version != CONTRACT_VERSION {
        return Err(PlannerErrorV1::invalid_input(format!(
            "Unsupported template contractVersion: {}",
            template.contract_version
        )));
    }
    validate_safe_id(&template.id, "template.id")?;
    validate_safe_text(&template.name, "template.name", MAX_TITLE_LEN, false)?;
    validate_rfc3339(&template.updated_at, "template.updatedAt")?;
    validate_preferences(&template.preferences)?;
    validate_items(&template.items)?;

    let serialized_len = serde_json::to_vec(template)
        .map_err(|e| PlannerErrorV1::internal(format!("Failed to serialize template: {e}")))?
        .len();
    if serialized_len > MAX_RECORD_JSON_BYTES {
        return Err(PlannerErrorV1::invalid_input(format!(
            "Template record exceeds maximum payload size of {MAX_RECORD_JSON_BYTES} bytes"
        )));
    }
    Ok(())
}

pub fn validate_bundle(bundle: &PortableBundleV1) -> Result<(), PlannerErrorV1> {
    if bundle.schema_version != BUNDLE_SCHEMA_VERSION {
        return Err(PlannerErrorV1::invalid_input(format!(
            "Unsupported bundle schemaVersion: {}",
            bundle.schema_version
        )));
    }
    if bundle.app_id != APP_ID {
        return Err(PlannerErrorV1::invalid_input(format!(
            "Invalid bundle appId: '{}'",
            bundle.app_id
        )));
    }
    validate_rfc3339(&bundle.exported_at, "bundle.exportedAt")?;
    if bundle.days.len() > MAX_BUNDLE_DAYS {
        return Err(PlannerErrorV1::invalid_input(format!(
            "Bundle exceeds max day count of {MAX_BUNDLE_DAYS}"
        )));
    }
    if bundle.templates.len() > MAX_BUNDLE_TEMPLATES {
        return Err(PlannerErrorV1::invalid_input(format!(
            "Bundle exceeds max template count of {MAX_BUNDLE_TEMPLATES}"
        )));
    }

    let mut day_ids = HashSet::with_capacity(bundle.days.len());
    for day in &bundle.days {
        validate_day_record(day)?;
        if !day_ids.insert(day.id.as_str()) {
            return Err(PlannerErrorV1::invalid_input(format!(
                "Duplicate day '{}' in bundle",
                day.id
            )));
        }
    }

    let mut template_ids = HashSet::with_capacity(bundle.templates.len());
    for template in &bundle.templates {
        validate_template_record(template)?;
        if !template_ids.insert(template.id.as_str()) {
            return Err(PlannerErrorV1::invalid_input(format!(
                "Duplicate template '{}' in bundle",
                template.id
            )));
        }
    }
    Ok(())
}

pub fn parse_day_record_json(raw: &str) -> Result<DayRecordV1, PlannerErrorV1> {
    if raw.len() > MAX_RECORD_JSON_BYTES {
        return Err(PlannerErrorV1::invalid_input(
            "Day record JSON exceeds maximum allowed size",
        ));
    }
    let record: DayRecordV1 = serde_json::from_str(raw)
        .map_err(|e| PlannerErrorV1::invalid_input(format!("Malformed day record JSON: {e}")))?;
    validate_day_record(&record)?;
    Ok(record)
}

pub fn parse_template_record_json(raw: &str) -> Result<TemplateRecordV1, PlannerErrorV1> {
    if raw.len() > MAX_RECORD_JSON_BYTES {
        return Err(PlannerErrorV1::invalid_input(
            "Template record JSON exceeds maximum allowed size",
        ));
    }
    let template: TemplateRecordV1 = serde_json::from_str(raw)
        .map_err(|e| PlannerErrorV1::invalid_input(format!("Malformed template JSON: {e}")))?;
    validate_template_record(&template)?;
    Ok(template)
}

pub fn parse_bundle_json(raw: &str) -> Result<PortableBundleV1, PlannerErrorV1> {
    if raw.len() > MAX_BUNDLE_JSON_BYTES {
        return Err(PlannerErrorV1::invalid_input(
            "Portable bundle JSON exceeds maximum allowed size",
        ));
    }
    let bundle: PortableBundleV1 = serde_json::from_str(raw)
        .map_err(|e| PlannerErrorV1::invalid_input(format!("Malformed bundle JSON: {e}")))?;
    validate_bundle(&bundle)?;
    Ok(bundle)
}
