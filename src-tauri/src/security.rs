use crate::contracts::PlannerErrorV1;
use url::Url;

/// Only the primary application window is granted IPC access.
pub const ALLOWED_WINDOW_LABEL: &str = "main";

/// Maximum reasonable item count per day plan to bound IPC payload sizes.
pub const MAX_ITEMS_PER_DAY: usize = 250;

/// Validates that an IPC caller originates from the bundled offline origin.
///
/// In debug builds only, the Vite dev server on `http://localhost:5173` is permitted.
pub fn validate_trusted_origin(url: &Url, allow_dev_localhost: bool) -> Result<(), PlannerErrorV1> {
    let scheme = url.scheme();
    let host = url.host_str();

    let is_bundled_tauri = match (scheme, host) {
        ("tauri", Some("localhost")) => true,
        ("http" | "https", Some("tauri.localhost")) => true,
        _ => false,
    };

    if is_bundled_tauri {
        return Ok(());
    }

    if allow_dev_localhost
        && scheme == "http"
        && host == Some("localhost")
        && url.port() == Some(5173)
    {
        return Ok(());
    }

    Err(PlannerErrorV1::permission_denied(
        "Untrusted origin is not permitted to invoke planner commands.",
    ))
}

/// Validates that the invoking webview belongs to a capability-granted window.
pub fn validate_window_label(label: &str) -> Result<(), PlannerErrorV1> {
    if label == ALLOWED_WINDOW_LABEL {
        Ok(())
    } else {
        Err(PlannerErrorV1::permission_denied(
            "This window is not authorized to invoke planner commands.",
        ))
    }
}

/// Enforces both window and origin checks on a live Tauri webview window.
pub fn validate_ipc_caller(
    window: &tauri::WebviewWindow,
    allow_dev_localhost: bool,
) -> Result<(), PlannerErrorV1> {
    validate_window_label(window.label())?;
    let current_url = window.url().map_err(|_| {
        PlannerErrorV1::permission_denied("Unable to verify caller origin for planner command.")
    })?;
    validate_trusted_origin(&current_url, allow_dev_localhost)
}

/// Validates a `YYYY-MM-DD` local calendar date string.
pub fn validate_local_date(date: &str) -> Result<(), PlannerErrorV1> {
    let bytes = date.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return Err(PlannerErrorV1::invalid_input(
            "Date must use YYYY-MM-DD format.",
        ));
    }

    let is_digits = |slice: &[u8]| slice.iter().all(|b| b.is_ascii_digit());
    if !is_digits(&bytes[0..4]) || !is_digits(&bytes[5..7]) || !is_digits(&bytes[8..10]) {
        return Err(PlannerErrorV1::invalid_input(
            "Date must contain valid numeric year, month, and day.",
        ));
    }

    let month: u8 = date[5..7].parse().unwrap_or(0);
    let day: u8 = date[8..10].parse().unwrap_or(0);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return Err(PlannerErrorV1::invalid_input(
            "Date month or day is out of range.",
        ));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_bundled_tauri_origins() {
        for raw in [
            "tauri://localhost/index.html",
            "https://tauri.localhost/",
            "http://tauri.localhost/today",
        ] {
            let url = Url::parse(raw).expect("valid URL");
            assert!(
                validate_trusted_origin(&url, false).is_ok(),
                "expected {raw} to be trusted"
            );
        }
    }

    #[test]
    fn rejects_untrusted_origins() {
        for raw in [
            "https://evil.example/app",
            "http://127.0.0.1:8080/",
            "http://localhost:5173/",
            "file:///etc/passwd",
            "data:text/html,<script>alert(1)</script>",
            "javascript:alert(1)",
        ] {
            let url = Url::parse(raw).expect("valid URL");
            let err = validate_trusted_origin(&url, false).unwrap_err();
            assert_eq!(
                err.code,
                crate::contracts::PlannerErrorCode::PermissionDenied,
                "expected {raw} to be rejected"
            );
        }
    }

    #[test]
    fn allows_dev_localhost_only_when_explicitly_enabled() {
        let dev_url = Url::parse("http://localhost:5173/").expect("valid URL");
        assert!(validate_trusted_origin(&dev_url, false).is_err());
        assert!(validate_trusted_origin(&dev_url, true).is_ok());

        let wrong_port = Url::parse("http://localhost:3000/").expect("valid URL");
        assert!(validate_trusted_origin(&wrong_port, true).is_err());
    }

    #[test]
    fn rejects_ungranted_window_labels() {
        assert!(validate_window_label("main").is_ok());
        let err = validate_window_label("untrusted-popup").unwrap_err();
        assert_eq!(
            err.code,
            crate::contracts::PlannerErrorCode::PermissionDenied
        );
    }

    #[test]
    fn validates_local_dates_strictly() {
        assert!(validate_local_date("2026-12-26").is_ok());
        assert!(validate_local_date("2026-13-01").is_err());
        assert!(validate_local_date("2026-00-10").is_err());
        assert!(validate_local_date("2026/12/26").is_err());
        assert!(validate_local_date("2026-12-26T00:00:00Z").is_err());
    }
}
