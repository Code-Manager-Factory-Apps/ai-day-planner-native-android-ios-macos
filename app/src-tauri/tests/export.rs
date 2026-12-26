use dayloom_lib::export::{write_plan_pdf, ExportPlan};
use std::{fs, path::PathBuf};

fn fixture() -> ExportPlan {
    serde_json::from_str(r#"{
      "date":"2026-12-26","timeZone":"Asia/Dhaka",
      "preferences":{"dayStart":"08:00","dayEnd":"18:00"},
      "blocks":[{"title":"A very long name with 日本語 and café and an unbroken-long-task-name-that-keeps-going","kind":"task","start":"09:00","end":"10:00","status":"done","reason":"Placed in the morning because focus is best then; keep this explanation readable over multiple lines."}],
      "unscheduled":[{"itemId":"overflow-1","estimateMinutes":40,"reason":"No room remains before day end."}]
    }"#).unwrap()
}

#[test]
fn renders_a_paginated_unicode_pdf_with_exception_details() {
    let temp = std::env::temp_dir().join(format!("dayloom-export-{}.pdf", std::process::id()));
    let font = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("plugins/day-services/fonts/DejaVuSans.ttf");
    let mut plan = fixture();
    for n in 0..80 {
        plan.blocks.push(dayloom_lib::export::Block { title: format!("Long block {n} — household planning and errands"), kind: "task".into(), start: "10:00".into(), end: "10:20".into(), status: "planned".into(), reason: "Recovery spacing protects enough time for focused work.".into() });
    }
    write_plan_pdf(&plan, &temp, &font).expect("PDF render");
    let bytes = fs::read(&temp).unwrap();
    assert!(bytes.starts_with(b"%PDF-"));
    assert!(bytes.len() > 15_000, "font and multiple pages should be embedded");
    let _ = fs::remove_file(temp);
}
