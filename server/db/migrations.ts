/**
 * DDL do Postgres, escrito à mão porque RLS, chaves compostas e
 * `ON DELETE SET NULL (coluna)` não cabem no gerador do Drizzle.
 *
 * Uma migration publicada nunca é editada: mudança de schema entra como versão
 * nova no fim da lista.
 */

export interface Migration {
  readonly version: number
  readonly name: string
  readonly sql: string
}

/** Papel sem privilégios com que o app consulta o banco. */
export const APP_ROLE = 'baremo_app'

const OWNER = `user_id TEXT NOT NULL DEFAULT current_setting('app.user_id') REFERENCES users(id) ON DELETE CASCADE`
const NOW = `TEXT NOT NULL DEFAULT iso_now()`

/** Tabelas com RLS. O teste de isolamento confere esta lista contra o banco. */
export const USER_TABLES = [
  'professional_profile',
  'app_settings',
  'colors',
  'patients',
  'cognitive_functions',
  'instruments',
  'instrument_secondary_functions',
  'classification_ranges',
  'assessments',
  'assessment_results',
  'attachments',
  'documents',
  'document_versions',
  'document_templates',
  'audit_log',
  'ai_config',
  'ai_sessions',
  'ai_messages',
  'ai_tool_calls',
  'consents',
  'ai_audit',
  'ai_skills',
  'transcriptions',
  'knowledge_documents',
  'knowledge_chunks'
] as const

const SYSTEM_TABLES = ['users', 'system_settings', 'admin_log', 'catalog_templates'] as const

const initial = `
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE FUNCTION iso_now() RETURNS text LANGUAGE sql VOLATILE AS
  $$ SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;

-- unaccent não é IMMUTABLE por depender do dicionário; aqui ele é fixo.
CREATE FUNCTION sem_acento(value text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS
  $$ SELECT lower(public.unaccent('public.unaccent'::regdictionary, value)) $$;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked')),
  must_change_password BOOLEAN NOT NULL DEFAULT false,
  password_reset_at TEXT,
  session_version INTEGER NOT NULL DEFAULT 1,
  created_at ${NOW},
  last_login_at TEXT
);

CREATE TABLE system_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE admin_log (
  id TEXT PRIMARY KEY,
  timestamp ${NOW},
  actor_name TEXT NOT NULL,
  summary TEXT NOT NULL
);

CREATE TABLE catalog_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  content_json TEXT NOT NULL,
  instrument_count INTEGER NOT NULL DEFAULT 0,
  function_count INTEGER NOT NULL DEFAULT 0,
  created_at ${NOW},
  updated_at ${NOW}
);

CREATE TABLE professional_profile (
  ${OWNER},
  id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  crp TEXT NOT NULL DEFAULT '',
  specialty TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  logo_data_url TEXT,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE app_settings (
  ${OWNER}, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (user_id, key)
);

CREATE TABLE colors (
  ${OWNER},
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  hex TEXT NOT NULL,
  "order" INTEGER NOT NULL DEFAULT 0,
  is_seed BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE patients (
  ${OWNER},
  id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  birth_date TEXT,
  sex TEXT NOT NULL DEFAULT 'unspecified',
  education TEXT,
  handedness TEXT NOT NULL DEFAULT 'unspecified',
  guardian TEXT,
  contact TEXT,
  notes TEXT,
  created_at ${NOW},
  archived_at TEXT,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX idx_patients_name ON patients (user_id, full_name);

CREATE TABLE cognitive_functions (
  ${OWNER},
  id TEXT NOT NULL,
  parent_id TEXT,
  name TEXT NOT NULL,
  description TEXT,
  "order" INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, parent_id) REFERENCES cognitive_functions (user_id, id)
    ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX idx_cognitive_functions_parent ON cognitive_functions (user_id, parent_id);

-- Excluir uma função remove o VÍNCULO com os instrumentos, não os instrumentos.
CREATE TABLE instruments (
  ${OWNER},
  id TEXT NOT NULL,
  parent_id TEXT,
  name TEXT NOT NULL,
  acronym TEXT,
  cognitive_function_id TEXT,
  min_age_years INTEGER,
  max_age_years INTEGER,
  reference TEXT,
  "order" INTEGER NOT NULL DEFAULT 0,
  inherits_ranges BOOLEAN NOT NULL DEFAULT true,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, parent_id) REFERENCES instruments (user_id, id)
    ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (user_id, cognitive_function_id) REFERENCES cognitive_functions (user_id, id)
    ON DELETE SET NULL (cognitive_function_id)
);
CREATE INDEX idx_instruments_parent ON instruments (user_id, parent_id);
CREATE INDEX idx_instruments_function ON instruments (user_id, cognitive_function_id);

CREATE TABLE instrument_secondary_functions (
  ${OWNER},
  instrument_id TEXT NOT NULL,
  cognitive_function_id TEXT NOT NULL,
  "order" INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, instrument_id, cognitive_function_id),
  FOREIGN KEY (user_id, instrument_id) REFERENCES instruments (user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, cognitive_function_id) REFERENCES cognitive_functions (user_id, id)
    ON DELETE CASCADE
);
CREATE INDEX idx_secondary_functions_function
  ON instrument_secondary_functions (user_id, cognitive_function_id);

CREATE TABLE classification_ranges (
  ${OWNER},
  id TEXT NOT NULL,
  instrument_id TEXT NOT NULL,
  score_type TEXT NOT NULL,
  classification_name TEXT NOT NULL,
  min_value DOUBLE PRECISION NOT NULL,
  max_value DOUBLE PRECISION NOT NULL,
  color_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  level INTEGER,
  inverted BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, instrument_id) REFERENCES instruments (user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, color_id) REFERENCES colors (user_id, id)
);
CREATE INDEX idx_ranges_instrument_type
  ON classification_ranges (user_id, instrument_id, score_type);

CREATE TABLE assessments (
  ${OWNER},
  id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  date TEXT NOT NULL,
  referral_reason TEXT,
  complaint TEXT,
  notes TEXT,
  created_at ${NOW},
  archived_at TEXT,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, patient_id) REFERENCES patients (user_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_assessments_patient ON assessments (user_id, patient_id);

-- range_id e range_version não têm FK de propósito: são rastro do snapshot.
-- A FK de instrumento é NO ACTION: barra a exclusão avulsa de um instrumento em
-- uso, mas só confere no fim do comando, o que deixa excluir a conta inteira.
CREATE TABLE assessment_results (
  ${OWNER},
  id TEXT NOT NULL,
  assessment_id TEXT NOT NULL,
  instrument_id TEXT NOT NULL,
  score_type TEXT NOT NULL,
  value DOUBLE PRECISION,
  status TEXT NOT NULL DEFAULT 'applied',
  classification_name TEXT,
  color_hex TEXT,
  range_id TEXT,
  range_version INTEGER,
  manually_overridden BOOLEAN NOT NULL DEFAULT false,
  notes TEXT,
  classification_level INTEGER,
  PRIMARY KEY (user_id, id),
  UNIQUE (user_id, assessment_id, instrument_id, score_type),
  FOREIGN KEY (user_id, assessment_id) REFERENCES assessments (user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, instrument_id) REFERENCES instruments (user_id, id)
);
CREATE INDEX idx_results_instrument ON assessment_results (user_id, instrument_id);

CREATE TABLE attachments (
  ${OWNER},
  id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  assessment_id TEXT,
  original_name TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  extension TEXT NOT NULL DEFAULT '',
  detected_mime TEXT NOT NULL DEFAULT '',
  size_bytes BIGINT NOT NULL DEFAULT 0,
  description TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  created_at ${NOW},
  archived_at TEXT,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, patient_id) REFERENCES patients (user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, assessment_id) REFERENCES assessments (user_id, id)
    ON DELETE SET NULL (assessment_id)
);
CREATE INDEX idx_attachments_patient ON attachments (user_id, patient_id);
CREATE INDEX idx_attachments_sha ON attachments (user_id, sha256);

CREATE TABLE documents (
  ${OWNER},
  id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  assessment_id TEXT,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  content_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  origin TEXT NOT NULL DEFAULT 'human',
  reviewed_at TEXT,
  created_at ${NOW},
  updated_at ${NOW},
  finalized_at TEXT,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, patient_id) REFERENCES patients (user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, assessment_id) REFERENCES assessments (user_id, id)
    ON DELETE SET NULL (assessment_id)
);
CREATE INDEX idx_documents_patient ON documents (user_id, patient_id);

CREATE TABLE document_versions (
  ${OWNER},
  id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  content_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at ${NOW},
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, document_id) REFERENCES documents (user_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_document_versions_document ON document_versions (user_id, document_id);

CREATE TABLE document_templates (
  ${OWNER},
  id TEXT NOT NULL,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  content_json TEXT NOT NULL,
  is_seed BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, id)
);

-- Sem FK para o que registra: a auditoria sobrevive à exclusão.
CREATE TABLE audit_log (
  ${OWNER},
  id TEXT NOT NULL,
  timestamp ${NOW},
  entity TEXT NOT NULL,
  entity_id TEXT,
  action TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, id)
);
CREATE INDEX idx_audit_timestamp ON audit_log (user_id, timestamp);

CREATE TABLE ai_config (
  ${OWNER},
  id TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT false,
  model TEXT NOT NULL DEFAULT '',
  transcription_model TEXT NOT NULL DEFAULT 'microsoft/mai-transcribe-2',
  key_cipher TEXT,
  key_hint TEXT,
  pseudonymize BOOLEAN NOT NULL DEFAULT true,
  monthly_token_budget INTEGER NOT NULL DEFAULT 1000000,
  tokens_used_this_month INTEGER NOT NULL DEFAULT 0,
  budget_period TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, id)
);

CREATE TABLE ai_sessions (
  ${OWNER},
  id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL,
  created_at ${NOW},
  updated_at ${NOW},
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, patient_id) REFERENCES patients (user_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_ai_sessions_patient ON ai_sessions (user_id, patient_id);

CREATE TABLE ai_messages (
  ${OWNER},
  id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  tool_name TEXT,
  created_at ${NOW},
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, session_id) REFERENCES ai_sessions (user_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_ai_messages_session ON ai_messages (user_id, session_id);

CREATE TABLE ai_tool_calls (
  ${OWNER},
  id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  message_id TEXT,
  tool_name TEXT NOT NULL,
  arguments_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL,
  result_summary TEXT,
  created_at ${NOW},
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, session_id) REFERENCES ai_sessions (user_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_ai_tool_calls_session ON ai_tool_calls (user_id, session_id);

CREATE TABLE consents (
  ${OWNER},
  id TEXT NOT NULL,
  scope TEXT NOT NULL,
  patient_id TEXT,
  granted_at ${NOW},
  consent_text_version TEXT NOT NULL,
  PRIMARY KEY (user_id, id),
  UNIQUE NULLS NOT DISTINCT (user_id, scope, patient_id),
  FOREIGN KEY (user_id, patient_id) REFERENCES patients (user_id, id) ON DELETE CASCADE
);

CREATE TABLE ai_audit (
  ${OWNER},
  id TEXT NOT NULL,
  timestamp ${NOW},
  session_id TEXT,
  patient_id TEXT,
  model TEXT NOT NULL DEFAULT '',
  tool_calls_json TEXT NOT NULL DEFAULT '[]',
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  pseudonymized BOOLEAN NOT NULL DEFAULT true,
  blocked_by_safety_filter BOOLEAN NOT NULL DEFAULT false,
  id_revalidation_failed BOOLEAN NOT NULL DEFAULT false,
  detail TEXT,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX idx_ai_audit_timestamp ON ai_audit (user_id, timestamp);

CREATE TABLE ai_skills (
  ${OWNER},
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  content TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  origin TEXT NOT NULL DEFAULT 'user',
  created_at ${NOW},
  updated_at ${NOW},
  PRIMARY KEY (user_id, id),
  UNIQUE (user_id, name)
);

CREATE TABLE transcriptions (
  ${OWNER},
  id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  assessment_id TEXT,
  title TEXT NOT NULL,
  original_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  error TEXT,
  model TEXT NOT NULL DEFAULT '',
  simulated BOOLEAN NOT NULL DEFAULT false,
  duration_seconds DOUBLE PRECISION,
  audio_file TEXT,
  segments_json TEXT NOT NULL DEFAULT '[]',
  speakers_json TEXT NOT NULL DEFAULT '{}',
  created_at ${NOW},
  updated_at ${NOW},
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, patient_id) REFERENCES patients (user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, assessment_id) REFERENCES assessments (user_id, id)
    ON DELETE SET NULL (assessment_id)
);
CREATE INDEX idx_transcriptions_patient ON transcriptions (user_id, patient_id);

CREATE TABLE knowledge_documents (
  ${OWNER},
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  original_name TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  extension TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  page_count INTEGER,
  chunk_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT,
  embedding_model TEXT,
  created_at ${NOW},
  updated_at ${NOW},
  PRIMARY KEY (user_id, id),
  UNIQUE (user_id, sha256)
);

-- Sem índice vetorial: a base de uma conta é pequena e a busca exata é rápida.
CREATE TABLE knowledge_chunks (
  ${OWNER},
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  page INTEGER,
  text TEXT NOT NULL,
  embedding vector(384) NOT NULL,
  search tsvector GENERATED ALWAYS AS (to_tsvector('simple', sem_acento(text))) STORED,
  FOREIGN KEY (user_id, document_id) REFERENCES knowledge_documents (user_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_knowledge_chunks_document ON knowledge_chunks (user_id, document_id);
CREATE INDEX idx_knowledge_chunks_search ON knowledge_chunks USING gin (search);

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${APP_ROLE}') THEN
    CREATE ROLE ${APP_ROLE} NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO ${APP_ROLE};
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE};
GRANT SELECT, INSERT, UPDATE, DELETE ON ${[...SYSTEM_TABLES, ...USER_TABLES].join(', ')} TO ${APP_ROLE};

${USER_TABLES.map(
  (table) => `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;
CREATE POLICY dono ON ${table}
  USING (user_id = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK (user_id = nullif(current_setting('app.user_id', true), ''));`
).join('\n')}
`

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, name: 'esquema-inicial', sql: initial }
]

export const TARGET_SCHEMA_VERSION = MIGRATIONS.at(-1)!.version
