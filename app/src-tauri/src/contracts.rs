use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Shared wire contract version matching `app/src/contracts.ts`.
pub const CONTRACT_VERSION: u8 = 1;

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
#[serde(rename_all = "camelCase")]
pub struct DayPreferencesV1 {
    pub day_start: String,
    pub day_end: String,
    pub high_energy_start: String,
    pub high_energy_end: String,
    pub meal_break_minutes: u32,
    pub break_minutes: u32,
    pub max_deep_work_blocks: u32,
    pub buffer_minutes: u32,
    pub protect_first_hour: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayItemV1 {
    pub id: String,
    pub title: String,
    pub estimate_minutes: u32,
    pub importance: Importance,
    pub kind: WorkKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due_at: Option<String>,
    pub do_today: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fixed_start: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fixed_end: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledBlockV1 {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item_id: Option<String>,
    pub title: String,
    pub kind: BlockKind,
    pub start: String,
    pub end: String,
    pub status: BlockStatus,
    pub locked: bool,
    pub reason: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub original_duration_minutes: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revised_duration_minutes: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnscheduledItemV1 {
    pub item_id: String,
    pub estimate_minutes: u32,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayPlanV1 {
    pub date: String,
    pub time_zone: String,
    pub preferences: DayPreferencesV1,
    pub items: Vec<DayItemV1>,
    pub blocks: Vec<ScheduledBlockV1>,
    pub unscheduled: Vec<UnscheduledItemV1>,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayRecordV1 {
    pub contract_version: u8,
    pub id: String,
    pub revision: u64,
    pub plan: DayPlanV1,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateRecordV1 {
    pub contract_version: u8,
    pub id: String,
    pub name: String,
    pub preferences: DayPreferencesV1,
    pub items: Vec<DayItemV1>,
    pub updated_at: String,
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
    pub contract_version: u8,
    pub code: PlannerErrorCode,
    pub message: String,
    pub retryable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<BTreeMap<String, ErrorDetailValue>>,
}

impl PlannerErrorV1 {
    pub fn new(code: PlannerErrorCode, message: impl Into<String>, retryable: bool) -> Self {
        Self {
            contract_version: CONTRACT_VERSION,
            code,
            message: message.into(),
            retryable,
            details: None,
        }
    }

    pub fn invalid_input(message: impl Into<String>) -> Self {
        Self::new(PlannerErrorCode::InvalidInput, message, false)
    }

    pub fn permission_denied(message: impl Into<String>) -> Self {
        Self::new(PlannerErrorCode::PermissionDenied, message, false)
    }

    pub fn storage_unavailable(message: impl Into<String>) -> Self {
        Self::new(PlannerErrorCode::StorageUnavailable, message, true)
    }
}
