-- CampusFlow Upgrade Migration 0004:
-- 1. Cryptographically signed instant digital certificates table
-- 2. Proactive student delay & counter-ready document pre-check columns on tokens
-- 3. Chained multi-counter workflow reference on services

ALTER TABLE services ADD COLUMN next_service_id TEXT;

ALTER TABLE tokens ADD COLUMN delay_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tokens ADD COLUMN precheck_ready INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  cert_id TEXT UNIQUE NOT NULL,
  template_type TEXT NOT NULL CHECK(template_type IN ('BONAFIDE', 'NOC', 'CHARACTER')),
  student_name TEXT NOT NULL,
  guardian_name TEXT NOT NULL,
  roll_number TEXT NOT NULL,
  course TEXT NOT NULL,
  semester TEXT NOT NULL,
  session TEXT NOT NULL,
  purpose TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'SIGNED', 'REVOKED')),
  signer_name TEXT,
  signer_designation TEXT,
  signature_hash TEXT,
  issued_at TEXT,
  revoked_at TEXT,
  revoke_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_documents_cert_id
  ON documents(cert_id);

CREATE INDEX IF NOT EXISTS idx_documents_status_created
  ON documents(status, created_at DESC);
