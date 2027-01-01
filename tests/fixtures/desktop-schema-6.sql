-- Esquema 6 do Baremo para desktop (0.19.0), como o aplicativo o deixa no disco.
-- Gerado das migrations dele; serve só para testar a importação.

CREATE TABLE professional_profile (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  crp TEXT NOT NULL DEFAULT '',
  specialty TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  logo_data_url TEXT
);

CREATE TABLE app_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

CREATE TABLE colors (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  hex TEXT NOT NULL,
  "order" INTEGER NOT NULL DEFAULT 0,
  is_seed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE patients (
  id TEXT PRIMARY KEY NOT NULL,
  full_name TEXT NOT NULL,
  birth_date TEXT,
  sex TEXT NOT NULL DEFAULT 'unspecified',
  education TEXT,
  handedness TEXT NOT NULL DEFAULT 'unspecified',
  guardian TEXT,
  contact TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  archived_at TEXT
);

CREATE INDEX idx_patients_name ON patients (full_name);

CREATE TABLE cognitive_functions (
  id TEXT PRIMARY KEY NOT NULL,
  parent_id TEXT REFERENCES cognitive_functions(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  "order" INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_cognitive_functions_parent ON cognitive_functions (parent_id);

CREATE TABLE instruments (
  id TEXT PRIMARY KEY NOT NULL,
  parent_id TEXT REFERENCES instruments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  acronym TEXT,
  cognitive_function_id TEXT REFERENCES cognitive_functions(id) ON DELETE SET NULL,
  min_age_years INTEGER,
  max_age_years INTEGER,
  reference TEXT,
  "order" INTEGER NOT NULL DEFAULT 0
  , inherits_ranges INTEGER NOT NULL DEFAULT 1);

CREATE INDEX idx_instruments_parent ON instruments (parent_id);

CREATE INDEX idx_instruments_function ON instruments (cognitive_function_id);

CREATE TABLE classification_ranges (
  id TEXT PRIMARY KEY NOT NULL,
  instrument_id TEXT NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
  score_type TEXT NOT NULL,
  classification_name TEXT NOT NULL,
  min_value REAL NOT NULL,
  max_value REAL NOT NULL,
  color_id TEXT NOT NULL REFERENCES colors(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL DEFAULT 1
  , level INTEGER, inverted INTEGER NOT NULL DEFAULT 0);

CREATE INDEX idx_ranges_instrument_type ON classification_ranges (instrument_id, score_type);

CREATE TABLE assessments (
  id TEXT PRIMARY KEY NOT NULL,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  referral_reason TEXT,
  complaint TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  archived_at TEXT
);

CREATE INDEX idx_assessments_patient ON assessments (patient_id);

CREATE TABLE assessment_results (
  id TEXT PRIMARY KEY NOT NULL,
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  instrument_id TEXT NOT NULL REFERENCES instruments(id) ON DELETE RESTRICT,
  score_type TEXT NOT NULL,
  value REAL,
  status TEXT NOT NULL DEFAULT 'applied',
  classification_name TEXT,
  color_hex TEXT,
  range_id TEXT,
  range_version INTEGER,
  manually_overridden INTEGER NOT NULL DEFAULT 0,
  notes TEXT
  , classification_level INTEGER);

CREATE INDEX idx_results_assessment ON assessment_results (assessment_id);

CREATE UNIQUE INDEX uq_results_assessment_instrument_type
  ON assessment_results (assessment_id, instrument_id, score_type);

CREATE TABLE attachments (
  id TEXT PRIMARY KEY NOT NULL,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  assessment_id TEXT REFERENCES assessments(id) ON DELETE SET NULL,
  original_name TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  extension TEXT NOT NULL DEFAULT '',
  detected_mime TEXT NOT NULL DEFAULT '',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  description TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  archived_at TEXT
);

CREATE INDEX idx_attachments_patient ON attachments (patient_id);

CREATE INDEX idx_attachments_sha ON attachments (sha256);

CREATE TABLE documents (
  id TEXT PRIMARY KEY NOT NULL,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  assessment_id TEXT REFERENCES assessments(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  content_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  origin TEXT NOT NULL DEFAULT 'human',
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finalized_at TEXT
);

CREATE INDEX idx_documents_patient ON documents (patient_id);

CREATE TABLE document_versions (
  id TEXT PRIMARY KEY NOT NULL,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  content_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX idx_document_versions_document ON document_versions (document_id);

CREATE TABLE document_templates (
  id TEXT PRIMARY KEY NOT NULL,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  content_json TEXT NOT NULL,
  is_seed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY NOT NULL,
  timestamp TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  entity TEXT NOT NULL,
  entity_id TEXT,
  action TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT ''
);

CREATE INDEX idx_audit_timestamp ON audit_log (timestamp);

CREATE TABLE ai_config (
  id TEXT PRIMARY KEY NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  model TEXT NOT NULL DEFAULT 'gemini-flash-latest',
  key_hint TEXT,
  key_persisted INTEGER NOT NULL DEFAULT 1,
  pseudonymize INTEGER NOT NULL DEFAULT 1,
  monthly_token_budget INTEGER NOT NULL DEFAULT 1000000,
  tokens_used_this_month INTEGER NOT NULL DEFAULT 0,
  budget_period TEXT NOT NULL DEFAULT ''
  , provider TEXT NOT NULL DEFAULT 'gemini', provider_keys TEXT NOT NULL DEFAULT '{}');

CREATE TABLE ai_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX idx_ai_sessions_patient ON ai_sessions (patient_id);

CREATE TABLE ai_messages (
  id TEXT PRIMARY KEY NOT NULL,
  session_id TEXT NOT NULL REFERENCES ai_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  tool_name TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX idx_ai_messages_session ON ai_messages (session_id);

CREATE TABLE ai_tool_calls (
  id TEXT PRIMARY KEY NOT NULL,
  session_id TEXT NOT NULL REFERENCES ai_sessions(id) ON DELETE CASCADE,
  message_id TEXT,
  tool_name TEXT NOT NULL,
  arguments_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL,
  result_summary TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX idx_ai_tool_calls_session ON ai_tool_calls (session_id);

CREATE TABLE consents (
  id TEXT PRIMARY KEY NOT NULL,
  scope TEXT NOT NULL,
  patient_id TEXT REFERENCES patients(id) ON DELETE CASCADE,
  granted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  consent_text_version TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_consents_scope_patient
  ON consents (scope, COALESCE(patient_id, ''));

CREATE TABLE ai_audit (
  id TEXT PRIMARY KEY NOT NULL,
  timestamp TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  session_id TEXT,
  patient_id TEXT,
  model TEXT NOT NULL DEFAULT '',
  tool_calls_json TEXT NOT NULL DEFAULT '[]',
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  pseudonymized INTEGER NOT NULL DEFAULT 1,
  blocked_by_safety_filter INTEGER NOT NULL DEFAULT 0,
  id_revalidation_failed INTEGER NOT NULL DEFAULT 0,
  detail TEXT
);

CREATE INDEX idx_ai_audit_timestamp ON ai_audit (timestamp);

CREATE TABLE ai_skills (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  content TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  origin TEXT NOT NULL DEFAULT 'user',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE UNIQUE INDEX uq_ai_skills_name ON ai_skills (name);

CREATE TABLE instrument_secondary_functions (
  instrument_id TEXT NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
  cognitive_function_id TEXT NOT NULL REFERENCES cognitive_functions(id) ON DELETE CASCADE,
  "order" INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (instrument_id, cognitive_function_id)
);

CREATE INDEX idx_secondary_functions_function ON instrument_secondary_functions (cognitive_function_id);

PRAGMA user_version = 6;
