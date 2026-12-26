//! Stable reminder identity and validation shared with day-services platform code.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockStartReminder {
    /// Stable schedule key: `dayloom:<ISO date>:<block id>`.
    pub id: String,
    pub title: String,
    pub body: String,
    /// RFC3339 local instant including the plan's explicit UTC offset.
    pub fire_at: String,
}

impl BlockStartReminder {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.id.is_empty() || self.id.len() > 160 || !self.id.starts_with("dayloom:") {
            return Err("Reminder id is invalid.");
        }
        if self.title.trim().is_empty() || self.title.chars().count() > 120 || self.body.chars().count() > 240 {
            return Err("Reminder text is invalid.");
        }
        let when = chrono::DateTime::parse_from_rfc3339(&self.fire_at).map_err(|_| "Reminder time must include a valid UTC offset.")?;
        if when.timestamp() <= chrono::Utc::now().timestamp() { return Err("Reminder time must be in the future."); }
        Ok(())
    }
}

/// Cancellation is expressed by the exact stable id used to schedule the alert.
pub fn validate_reminder_id(id: &str) -> Result<(), &'static str> {
    if id.starts_with("dayloom:") && id.len() <= 160 { Ok(()) } else { Err("Reminder id is invalid.") }
}
