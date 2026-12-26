//! PDF rendering primitives used by the day-services plugin.
//! The caller must pass a path obtained from the native save dialog; this module
//! never chooses a user-visible destination on its own.
use printpdf::{BuiltinFont, Mm, PdfDocument};
use serde::Deserialize;
use std::{fs::File, io::{BufReader, BufWriter}, path::Path};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPlan {
    pub date: String,
    pub time_zone: String,
    pub preferences: Preferences,
    #[serde(default)] pub blocks: Vec<Block>,
    #[serde(default)] pub unscheduled: Vec<Overflow>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preferences { pub day_start: String, pub day_end: String }
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Block {
    pub title: String, pub kind: String, pub start: String, pub end: String,
    pub status: String, pub reason: String,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Overflow { pub item_id: String, pub estimate_minutes: u32, pub reason: String }

const PAGE_H: f64 = 297.0;
const PAGE_W: f64 = 210.0;
const LEFT: f64 = 17.0;
const BODY_BOTTOM: f64 = 20.0;

fn wrap(text: &str, max_chars: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut line = String::new();
    for word in text.split_whitespace() {
        let word_len = word.chars().count();
        if !line.is_empty() && line.chars().count() + 1 + word_len > max_chars {
            out.push(std::mem::take(&mut line));
        }
        if !line.is_empty() { line.push(' '); }
        line.push_str(word);
        // Keep unbroken long names readable without clipping the page.
        while line.chars().count() > max_chars {
            let tail: String = line.chars().skip(max_chars).collect();
            line = line.chars().take(max_chars).collect();
            out.push(std::mem::take(&mut line));
            line = tail;
        }
    }
    if !line.is_empty() { out.push(line); }
    if out.is_empty() { out.push(String::new()); }
    out
}

/// Writes a paginated, searchable PDF using the bundled DejaVu Sans font. The
/// plan is rendered as text rather than HTML so untrusted titles/reasons cannot
/// become markup or executable content.
pub fn write_plan_pdf(plan: &ExportPlan, destination: &Path, font_path: &Path) -> Result<(), String> {
    if destination.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("pdf")) != Some(true) {
        return Err("Choose a destination ending in .pdf.".into());
    }
    if plan.date.len() != 10 || plan.blocks.len() > 500 || plan.unscheduled.len() > 500 {
        return Err("The plan is invalid or too large to export.".into());
    }
    let (doc, first_page, first_layer) = PdfDocument::new("Dayloom day plan", Mm(PAGE_W), Mm(PAGE_H), "Plan");
    let font_file = File::open(font_path).map_err(|_| "Bundled PDF font is unavailable.")?;
    let font = doc.add_external_font(BufReader::new(font_file)).map_err(|e| format!("Could not load PDF font: {e}"))?;
    let mut page = first_page;
    let mut layer = doc.get_page(page).get_layer(first_layer);
    let mut y = PAGE_H - 19.0;
    let mut page_number = 1u32;
    let mut line_count = 0usize;
    let lines_per_page = 47usize;
    let mut draw = |text: &str, size: f64, bold: bool| {
        if line_count >= lines_per_page {
            page_number += 1;
            let (new_page, new_layer) = doc.add_page(Mm(PAGE_W), Mm(PAGE_H), format!("Plan {page_number}"));
            page = new_page;
            layer = doc.get_page(page).get_layer(new_layer);
            y = PAGE_H - 19.0;
            line_count = 0;
        }
        layer.use_text(text, size, Mm(LEFT), Mm(y), &font);
        y -= if bold { 7.3 } else { 5.2 };
        line_count += 1;
    };
    draw("DAYLOOM  /  DAY PLAN", 17.0, true);
    draw(&format!("{}   ·   {}   ·   {}–{}", plan.date, plan.time_zone, plan.preferences.day_start, plan.preferences.day_end), 9.0, false);
    y -= 3.0;
    draw("SCHEDULE", 11.0, true);
    let mut blocks: Vec<&Block> = plan.blocks.iter().collect();
    blocks.sort_by(|a, b| a.start.cmp(&b.start));
    for block in blocks {
        for (i, line) in wrap(&format!("{}–{}  [{} · {}]  {}", block.start, block.end, block.kind, block.status, block.title), 72).iter().enumerate() {
            draw(line, 9.5, i == 0);
        }
        for line in wrap(&format!("Why: {}", block.reason), 86) { draw(&line, 8.5, false); }
        y -= 1.0;
    }
    y -= 2.0;
    draw(&format!("UNSCHEDULED ({})", plan.unscheduled.len()), 11.0, true);
    if plan.unscheduled.is_empty() { draw("Everything on today's list is scheduled.", 9.0, false); }
    for item in &plan.unscheduled {
        for (i, line) in wrap(&format!("{}  ·  {} min  ·  {}", item.item_id, item.estimate_minutes, item.reason), 82).iter().enumerate() { draw(line, 9.0, i == 0); }
    }
    drop(draw);
    let _ = BODY_BOTTOM;
    let output = File::create(destination).map_err(|e| format!("Could not create PDF: {e}"))?;
    doc.save(&mut BufWriter::new(output)).map_err(|e| format!("Could not write PDF: {e}"))
}

#[allow(dead_code)]
fn _font_fallback_is_not_used() -> BuiltinFont { BuiltinFont::Helvetica }
