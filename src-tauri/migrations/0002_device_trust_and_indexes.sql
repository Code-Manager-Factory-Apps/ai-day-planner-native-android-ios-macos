CREATE TABLE IF NOT EXISTS device_trust_state (
    device_id TEXT PRIMARY KEY NOT NULL,
    display_name TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    trusted INTEGER NOT NULL CHECK (trusted IN (0, 1)),
    paired_at TEXT NOT NULL,
    revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_days_updated_at ON days(updated_at);
CREATE INDEX IF NOT EXISTS idx_templates_name ON templates(name);
