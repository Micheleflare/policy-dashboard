'use strict';
// SQLite storage using Node's built-in driver (node:sqlite, Node 22.13+).

const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS clients (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  email      TEXT,
  phone      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS policies (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  policy_number   TEXT NOT NULL UNIQUE,
  client_id       INTEGER NOT NULL REFERENCES clients(id),
  carrier         TEXT NOT NULL,
  line            TEXT NOT NULL CHECK (line IN ('auto','home','renters','life','health','commercial','umbrella')),
  premium_annual  INTEGER NOT NULL CHECK (premium_annual >= 0),   -- whole dollars
  effective_date  TEXT NOT NULL,                                  -- YYYY-MM-DD
  expiration_date TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active','renewed','lapsed','cancelled')),
  renewed_from_id INTEGER REFERENCES policies(id),
  CHECK (expiration_date > effective_date)
);
CREATE INDEX IF NOT EXISTS idx_policies_expiration ON policies(expiration_date);
CREATE INDEX IF NOT EXISTS idx_policies_client ON policies(client_id);

CREATE TABLE IF NOT EXISTS renewal_alerts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  policy_id   INTEGER NOT NULL REFERENCES policies(id),
  window_days INTEGER NOT NULL,          -- 60, 30 or 7 days before expiration
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (policy_id, window_days)        -- never alert twice for the same window
);
`;

function openDb(file = process.env.DATABASE || path.join(__dirname, '..', 'db', 'policies.db')) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

module.exports = { openDb, SCHEMA };
