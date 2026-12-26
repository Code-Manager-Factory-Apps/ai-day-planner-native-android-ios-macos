CREATE TABLE IF NOT EXISTS days (
    id TEXT PRIMARY KEY NOT NULL,
    contract_version INTEGER NOT NULL CHECK (contract_version = 1),
    revision INTEGER NOT NULL CHECK (revision >= 1),
    time_zone TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    plan_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS templates (
    id TEXT PRIMARY KEY NOT NULL,
    contract_version INTEGER NOT NULL CHECK (contract_version = 1),
    name TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    template_json TEXT NOT NULL
);
