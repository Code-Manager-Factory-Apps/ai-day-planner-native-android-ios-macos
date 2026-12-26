pub mod contracts;
pub mod security;

use contracts::{
    DayRecordV1, PlannerErrorV1, TemplateRecordV1, CONTRACT_VERSION,
};
use security::{validate_ipc_caller, validate_local_date, MAX_ITEMS_PER_DAY};

fn allow_dev_origin() -> bool {
    cfg!(debug_assertions)
}

#[tauri::command]
fn day_get(window: tauri::WebviewWindow, date: String) -> Result<Option<DayRecordV1>, PlannerErrorV1> {
    validate_ipc_caller(&window, allow_dev_origin())?;
    validate_local_date(&date)?;
    Err(PlannerErrorV1::storage_unavailable(
        "Local storage backend is not yet attached.",
    ))
}

#[tauri::command]
fn day_save(
    window: tauri::WebviewWindow,
    record: DayRecordV1,
    expected_revision: Option<u64>,
) -> Result<DayRecordV1, PlannerErrorV1> {
    validate_ipc_caller(&window, allow_dev_origin())?;
    let _ = expected_revision;

    if record.contract_version != CONTRACT_VERSION {
        return Err(PlannerErrorV1::invalid_input(
            "Unsupported contract version.",
        ));
    }
    validate_local_date(&record.id)?;
    if record.id != record.plan.date {
        return Err(PlannerErrorV1::invalid_input(
            "Record id must match plan date.",
        ));
    }
    if record.plan.items.len() > MAX_ITEMS_PER_DAY {
        return Err(PlannerErrorV1::invalid_input(
            "Day plan exceeds maximum allowed items.",
        ));
    }

    Err(PlannerErrorV1::storage_unavailable(
        "Local storage backend is not yet attached.",
    ))
}

#[tauri::command]
fn day_list(
    window: tauri::WebviewWindow,
    limit: Option<u32>,
) -> Result<Vec<DayRecordV1>, PlannerErrorV1> {
    validate_ipc_caller(&window, allow_dev_origin())?;
    if matches!(limit, Some(0)) {
        return Err(PlannerErrorV1::invalid_input(
            "List limit must be greater than zero.",
        ));
    }
    Err(PlannerErrorV1::storage_unavailable(
        "Local storage backend is not yet attached.",
    ))
}

#[tauri::command]
fn day_delete(
    window: tauri::WebviewWindow,
    date: String,
    expected_revision: u64,
) -> Result<(), PlannerErrorV1> {
    validate_ipc_caller(&window, allow_dev_origin())?;
    let _ = expected_revision;
    validate_local_date(&date)?;
    Err(PlannerErrorV1::storage_unavailable(
        "Local storage backend is not yet attached.",
    ))
}

#[tauri::command]
fn template_list(window: tauri::WebviewWindow) -> Result<Vec<TemplateRecordV1>, PlannerErrorV1> {
    validate_ipc_caller(&window, allow_dev_origin())?;
    Err(PlannerErrorV1::storage_unavailable(
        "Local storage backend is not yet attached.",
    ))
}

/// Builds the Tauri application with all registered planner commands and security boundaries.
pub fn build_app() -> tauri::Builder<tauri::Wry> {
    tauri::Builder::default().invoke_handler(tauri::generate_handler![
        day_get,
        day_save,
        day_list,
        day_delete,
        template_list,
    ])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    build_app()
        .run(tauri::generate_context!())
        .expect("error while running Dayloom");
}

#[cfg(test)]
mod tests {
    use super::*;
    use contracts::PlannerErrorCode;

    #[test]
    fn error_contract_serializes_with_expected_fields() {
        let err = PlannerErrorV1::permission_denied("Untrusted origin");
        let json = serde_json::to_value(&err).expect("serialize error");
        assert_eq!(json["contractVersion"], CONTRACT_VERSION);
        assert_eq!(json["code"], "PERMISSION_DENIED");
        assert_eq!(json["retryable"], false);
        assert_eq!(json["message"], "Untrusted origin");
    }

    #[test]
    fn security_config_enforces_strict_offline_csp_and_scoped_capabilities() {
        let tauri_conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("valid tauri.conf.json");

        assert_eq!(tauri_conf["productName"], "Dayloom");
        assert_eq!(tauri_conf["identifier"], "app.dayloom.planner");
        assert_eq!(tauri_conf["app"]["withGlobalTauri"], false);

        let csp = tauri_conf["app"]["security"]["csp"]
            .as_str()
            .expect("CSP string");
        assert!(csp.contains("default-src 'self'"));
        assert!(csp.contains("script-src 'self'"));
        assert!(csp.contains("object-src 'none'"));
        assert!(!csp.contains("unsafe-eval"));
        assert!(!csp.contains("unsafe-inline"));

        let cap: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json"))
                .expect("valid capability");
        assert_eq!(cap["local"], true);
        assert!(cap.get("remote").is_none());
        assert_eq!(cap["windows"], serde_json::json!(["main"]));

        let _ = PlannerErrorCode::PermissionDenied;
    }
}
