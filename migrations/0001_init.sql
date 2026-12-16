-- CampusFlow D1 / SQLite Schema Migration 0001

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('ADMIN', 'STAFF')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code_prefix TEXT NOT NULL UNIQUE,
  description TEXT,
  default_service_sec INTEGER NOT NULL DEFAULT 180,
  rolling_avg_sec INTEGER NOT NULL DEFAULT 180,
  opening_hours TEXT NOT NULL DEFAULT '09:30 AM – 04:30 PM',
  next_open_label TEXT NOT NULL DEFAULT 'Tomorrow 09:30 AM IST',
  max_queue_capacity INTEGER NOT NULL DEFAULT 999,
  next_service_id TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS counters (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  service_id TEXT NOT NULL REFERENCES services(id),
  current_staff_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'CLOSED' CHECK(status IN ('OPEN', 'PAUSED', 'CLOSED')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tokens (
  id TEXT PRIMARY KEY,
  token_code TEXT NOT NULL,
  sequence_number INTEGER NOT NULL,
  queue_date TEXT NOT NULL,
  student_identifier TEXT NOT NULL,
  student_name TEXT,
  service_id TEXT NOT NULL REFERENCES services(id),
  counter_id TEXT REFERENCES counters(id),
  status TEXT NOT NULL CHECK(status IN ('WAITING', 'CALLED', 'SERVING', 'SERVED', 'SKIPPED', 'CANCELLED')),
  priority INTEGER NOT NULL DEFAULT 0,
  is_reserved INTEGER NOT NULL DEFAULT 0,
  requeue_count INTEGER NOT NULL DEFAULT 0,
  delay_count INTEGER NOT NULL DEFAULT 0,
  precheck_ready INTEGER NOT NULL DEFAULT 0,
  sort_timestamp INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  called_at TEXT,
  serving_started_at TEXT,
  completed_at TEXT,
  skipped_at TEXT,
  UNIQUE(service_id, queue_date, sequence_number)
);

CREATE INDEX IF NOT EXISTS idx_tokens_queue
  ON tokens(service_id, queue_date, status, priority DESC, sort_timestamp ASC);

CREATE INDEX IF NOT EXISTS idx_tokens_student_active
  ON tokens(student_identifier, service_id, queue_date, status);

CREATE TABLE IF NOT EXISTS token_events (
  id TEXT PRIMARY KEY,
  token_id TEXT NOT NULL REFERENCES tokens(id),
  action TEXT NOT NULL CHECK(action IN ('CREATED', 'CALLED', 'SERVING', 'SERVED', 'SKIPPED', 'REQUEUED', 'TRANSFERRED', 'CANCELLED')),
  actor_id TEXT,
  metadata TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_token_events_created
  ON token_events(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_counters_service_status
  ON counters(service_id, status);

CREATE INDEX IF NOT EXISTS idx_tokens_date_status
  ON tokens(queue_date, status, service_id);

CREATE INDEX IF NOT EXISTS idx_tokens_counter_active
  ON tokens(counter_id, queue_date, status);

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

