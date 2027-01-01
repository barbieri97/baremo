/**
 * Schema Drizzle (Postgres).
 *
 * Toda tabela de usuário tem `user_id`, preenchido pelo banco a partir de
 * `app.user_id`, a variável que `withUser` define na transação. As políticas de
 * RLS, chaves e índices ficam em `migrations.ts`: nenhuma consulta precisa
 * lembrar de filtrar por conta, e uma cláusula esquecida não vaza prontuário.
 */

import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  customType,
  doublePrecision,
  integer,
  pgTable,
  text
} from 'drizzle-orm/pg-core'

const now = sql`iso_now()`
const owner = () =>
  text('user_id')
    .notNull()
    .default(sql`current_setting('app.user_id')`)

const vector = customType<{ data: number[] | Float32Array; driverData: string }>({
  dataType: () => 'vector(384)',
  toDriver: (value) => `[${Array.from(value).join(',')}]`
})

// ─── Sistema (sem RLS: não guarda dado clínico) ──────────────────────────────

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** Sempre em minúsculas. */
  email: text('email').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('user'),
  status: text('status').notNull().default('active'),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  passwordResetAt: text('password_reset_at'),
  /** Sobe a cada troca de senha ou bloqueio; sessão com número antigo cai. */
  sessionVersion: integer('session_version').notNull().default(1),
  createdAt: text('created_at').notNull().default(now),
  lastLoginAt: text('last_login_at')
})

export const systemSettings = pgTable('system_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull()
})

/** Ações administrativas, sem dado de paciente. */
export const adminLog = pgTable('admin_log', {
  id: text('id').primaryKey(),
  timestamp: text('timestamp').notNull().default(now),
  actorName: text('actor_name').notNull(),
  summary: text('summary').notNull()
})

/** Modelos de catálogo publicados pelo admin, no formato `baremo/catalog@1`. */
export const catalogTemplates = pgTable('catalog_templates', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  contentJson: text('content_json').notNull(),
  instrumentCount: integer('instrument_count').notNull().default(0),
  functionCount: integer('function_count').notNull().default(0),
  createdAt: text('created_at').notNull().default(now),
  updatedAt: text('updated_at').notNull().default(now)
})

// ─── Configuração ────────────────────────────────────────────────────────────

/** Registro único: `id` é sempre `'singleton'` (§4.1, premissa P1). */
export const professionalProfile = pgTable('professional_profile', {
  userId: owner(),
  id: text('id').notNull(),
  name: text('name').notNull().default(''),
  crp: text('crp').notNull().default(''),
  specialty: text('specialty').notNull().default(''),
  phone: text('phone').notNull().default(''),
  email: text('email').notNull().default(''),
  address: text('address').notNull().default(''),
  logoDataUrl: text('logo_data_url')
})

/** Pares chave/valor para preferências que não merecem tabela própria. */
export const appSettings = pgTable('app_settings', {
  userId: owner(),
  key: text('key').notNull(),
  value: text('value').notNull()
})

export const colors = pgTable('colors', {
  userId: owner(),
  id: text('id').notNull(),
  name: text('name').notNull(),
  hex: text('hex').notNull(),
  order: integer('order').notNull().default(0),
  isSeed: boolean('is_seed').notNull().default(false)
})

// ─── Prontuário ──────────────────────────────────────────────────────────────

export const patients = pgTable('patients', {
  userId: owner(),
  id: text('id').notNull(),
  fullName: text('full_name').notNull(),
  birthDate: text('birth_date'),
  sex: text('sex').notNull().default('unspecified'),
  education: text('education'),
  handedness: text('handedness').notNull().default('unspecified'),
  guardian: text('guardian'),
  contact: text('contact'),
  notes: text('notes'),
  createdAt: text('created_at').notNull().default(now),
  archivedAt: text('archived_at')
})

export const cognitiveFunctions = pgTable('cognitive_functions', {
  userId: owner(),
  id: text('id').notNull(),
  parentId: text('parent_id'),
  name: text('name').notNull(),
  description: text('description'),
  order: integer('order').notNull().default(0)
})

export const instruments = pgTable('instruments', {
  userId: owner(),
  id: text('id').notNull(),
  parentId: text('parent_id'),
  name: text('name').notNull(),
  acronym: text('acronym'),
  cognitiveFunctionId: text('cognitive_function_id'),
  minAgeYears: integer('min_age_years'),
  maxAgeYears: integer('max_age_years'),
  reference: text('reference'),
  order: integer('order').notNull().default(0),
  /**
   * As faixas vêm do ancestral mais próximo que NÃO herda (§4.6).
   *
   * Falso significa "este instrumento usa os conjuntos dele", inclusive quando
   * não tem nenhum — é assim que um subteste diz "não classifico" mesmo com o
   * pai classificando.
   */
  inheritsRanges: boolean('inherits_ranges').notNull().default(true)
})

/**
 * Funções SECUNDÁRIAS de um instrumento (migration 6). A principal continua em
 * `instruments.cognitive_function_id`. Agrupar resultados usa só a principal; as
 * secundárias são etiqueta informativa ("também avalia: …").
 */
export const instrumentSecondaryFunctions = pgTable('instrument_secondary_functions', {
  userId: owner(),
  instrumentId: text('instrument_id').notNull(),
  cognitiveFunctionId: text('cognitive_function_id').notNull(),
  order: integer('order').notNull().default(0)
})

export const classificationRanges = pgTable('classification_ranges', {
  userId: owner(),
  id: text('id').notNull(),
  instrumentId: text('instrument_id').notNull(),
  scoreType: text('score_type').notNull(),
  classificationName: text('classification_name').notNull(),
  minValue: doublePrecision('min_value').notNull(),
  maxValue: doublePrecision('max_value').notNull(),
  colorId: text('color_id').notNull(),
  version: integer('version').notNull().default(1),
  /** Ordinal 1–5 que dá ordem ao nome livre da faixa (§4.6). Nulo = não definido. */
  level: integer('level'),
  /** Escore alto indica PIOR desempenho — escalas de sintoma. */
  inverted: boolean('inverted').notNull().default(false)
})

export const assessments = pgTable('assessments', {
  userId: owner(),
  id: text('id').notNull(),
  patientId: text('patient_id').notNull(),
  date: text('date').notNull(),
  referralReason: text('referral_reason'),
  complaint: text('complaint'),
  notes: text('notes'),
  createdAt: text('created_at').notNull().default(now),
  archivedAt: text('archived_at')
})

export const assessmentResults = pgTable('assessment_results', {
  userId: owner(),
  id: text('id').notNull(),
  assessmentId: text('assessment_id').notNull(),
  instrumentId: text('instrument_id').notNull(),
  scoreType: text('score_type').notNull(),
  value: doublePrecision('value'),
  status: text('status').notNull().default('applied'),
  // Snapshot imutável da classificação — ADR-004.
  classificationName: text('classification_name'),
  colorHex: text('color_hex'),
  rangeId: text('range_id'),
  rangeVersion: integer('range_version'),
  manuallyOverridden: boolean('manually_overridden').notNull().default(false),
  notes: text('notes'),
  /** Nível 1–5 da faixa que classificou, copiado no snapshot. Nulo antes da migration 2. */
  classificationLevel: integer('classification_level')
})

// ─── Arquivos (§8) ───────────────────────────────────────────────────────────

export const attachments = pgTable('attachments', {
  userId: owner(),
  id: text('id').notNull(),
  patientId: text('patient_id').notNull(),
  assessmentId: text('assessment_id'),
  originalName: text('original_name').notNull(),
  sha256: text('sha256').notNull(),
  extension: text('extension').notNull().default(''),
  detectedMime: text('detected_mime').notNull().default(''),
  sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull().default(0),
  description: text('description'),
  /** JSON array — o volume de tags não justifica tabela de junção. */
  tags: text('tags').notNull().default('[]'),
  createdAt: text('created_at').notNull().default(now),
  archivedAt: text('archived_at')
})

// ─── Documentos (§9) ─────────────────────────────────────────────────────────

export const documents = pgTable('documents', {
  userId: owner(),
  id: text('id').notNull(),
  patientId: text('patient_id').notNull(),
  assessmentId: text('assessment_id'),
  type: text('type').notNull(),
  title: text('title').notNull(),
  /** JSON do TipTap, nunca HTML (§9.4). */
  contentJson: text('content_json').notNull(),
  status: text('status').notNull().default('draft'),
  origin: text('origin').notNull().default('human'),
  reviewedAt: text('reviewed_at'),
  createdAt: text('created_at').notNull().default(now),
  updatedAt: text('updated_at').notNull().default(now),
  finalizedAt: text('finalized_at')
})

export const documentVersions = pgTable('document_versions', {
  userId: owner(),
  id: text('id').notNull(),
  documentId: text('document_id').notNull(),
  contentJson: text('content_json').notNull(),
  reason: text('reason').notNull(),
  createdAt: text('created_at').notNull().default(now)
})

export const documentTemplates = pgTable('document_templates', {
  userId: owner(),
  id: text('id').notNull(),
  type: text('type').notNull(),
  name: text('name').notNull(),
  contentJson: text('content_json').notNull(),
  isSeed: boolean('is_seed').notNull().default(false)
})

// ─── Auditoria (§4.12) ───────────────────────────────────────────────────────

export const auditLog = pgTable('audit_log', {
  userId: owner(),
  id: text('id').notNull(),
  timestamp: text('timestamp').notNull().default(now),
  entity: text('entity').notNull(),
  entityId: text('entity_id'),
  action: text('action').notNull(),
  summary: text('summary').notNull().default('')
})

// ─── Módulo de IA (§4.11, §10) ───────────────────────────────────────────────

/** Registro único por conta. A chave da Gateway fica cifrada (AES-256-GCM). */
export const aiConfig = pgTable('ai_config', {
  userId: owner(),
  id: text('id').notNull(),
  enabled: boolean('enabled').notNull().default(false),
  model: text('model').notNull().default(''),
  transcriptionModel: text('transcription_model').notNull().default('microsoft/mai-transcribe-2'),
  /** Nunca sai do servidor; a interface só vê `keyHint`. */
  keyCipher: text('key_cipher'),
  keyHint: text('key_hint'),
  pseudonymize: boolean('pseudonymize').notNull().default(true),
  monthlyTokenBudget: integer('monthly_token_budget').notNull().default(1_000_000),
  tokensUsedThisMonth: integer('tokens_used_this_month').notNull().default(0),
  budgetPeriod: text('budget_period').notNull().default('')
})

export const aiSessions = pgTable('ai_sessions', {
  userId: owner(),
  id: text('id').notNull(),
  /** Imutável após a criação — §10.1, princípio 3. */
  patientId: text('patient_id').notNull(),
  title: text('title').notNull().default(''),
  model: text('model').notNull(),
  createdAt: text('created_at').notNull().default(now),
  updatedAt: text('updated_at').notNull().default(now)
})

export const aiMessages = pgTable('ai_messages', {
  userId: owner(),
  id: text('id').notNull(),
  sessionId: text('session_id').notNull(),
  role: text('role').notNull(),
  text: text('text').notNull().default(''),
  toolName: text('tool_name'),
  createdAt: text('created_at').notNull().default(now)
})

export const aiToolCalls = pgTable('ai_tool_calls', {
  userId: owner(),
  id: text('id').notNull(),
  sessionId: text('session_id').notNull(),
  messageId: text('message_id'),
  toolName: text('tool_name').notNull(),
  argumentsJson: text('arguments_json').notNull().default('{}'),
  status: text('status').notNull(),
  resultSummary: text('result_summary'),
  createdAt: text('created_at').notNull().default(now)
})

export const consents = pgTable('consents', {
  userId: owner(),
  id: text('id').notNull(),
  scope: text('scope').notNull(),
  patientId: text('patient_id'),
  grantedAt: text('granted_at').notNull().default(now),
  consentTextVersion: text('consent_text_version').notNull()
})

export const aiAudit = pgTable('ai_audit', {
  userId: owner(),
  id: text('id').notNull(),
  timestamp: text('timestamp').notNull().default(now),
  sessionId: text('session_id'),
  patientId: text('patient_id'),
  model: text('model').notNull().default(''),
  toolCallsJson: text('tool_calls_json').notNull().default('[]'),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  pseudonymized: boolean('pseudonymized').notNull().default(true),
  blockedBySafetyFilter: boolean('blocked_by_safety_filter').notNull().default(false),
  idRevalidationFailed: boolean('id_revalidation_failed').notNull().default(false),
  detail: text('detail')
})

/**
 * Skills do assistente: prompts reutilizáveis, GLOBAIS — não pertencem a um
 * paciente e ficam fora do `AgentReadRepository`. Por isso não podem conter
 * dado clínico.
 */
export const aiSkills = pgTable('ai_skills', {
  userId: owner(),
  id: text('id').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  content: text('content').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  /** `'agent'` quando criada pelo assistente via `criar_skill` (§10.7). */
  origin: text('origin').notNull().default('user'),
  createdAt: text('created_at').notNull().default(now),
  updatedAt: text('updated_at').notNull().default(now)
})

export const SINGLETON_ID = 'singleton'

// ─── Transcrições ────────────────────────────────────────────────────────────

export const transcriptions = pgTable('transcriptions', {
  userId: owner(),
  id: text('id').notNull(),
  patientId: text('patient_id').notNull(),
  assessmentId: text('assessment_id'),
  title: text('title').notNull(),
  originalName: text('original_name').notNull(),
  /** `queued | processing | ready | failed` */
  status: text('status').notNull().default('queued'),
  error: text('error'),
  model: text('model').notNull().default(''),
  simulated: boolean('simulated').notNull().default(false),
  durationSeconds: doublePrecision('duration_seconds'),
  /** Arquivo temporário; nulo assim que o áudio é apagado. */
  audioFile: text('audio_file'),
  segmentsJson: text('segments_json').notNull().default('[]'),
  speakersJson: text('speakers_json').notNull().default('{}'),
  createdAt: text('created_at').notNull().default(now),
  updatedAt: text('updated_at').notNull().default(now)
})

// ─── Base de referências ─────────────────────────────────────────────────────

export const knowledgeDocuments = pgTable('knowledge_documents', {
  userId: owner(),
  id: text('id').notNull(),
  title: text('title').notNull(),
  originalName: text('original_name').notNull(),
  sha256: text('sha256').notNull(),
  extension: text('extension').notNull(),
  mime: text('mime').notNull(),
  sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
  pageCount: integer('page_count'),
  chunkCount: integer('chunk_count').notNull().default(0),
  /** `pending | indexing | ready | failed | no_text` */
  status: text('status').notNull().default('pending'),
  error: text('error'),
  /** Modelo que gerou os vetores; outro modelo exige reindexar. */
  embeddingModel: text('embedding_model'),
  createdAt: text('created_at').notNull().default(now),
  updatedAt: text('updated_at').notNull().default(now)
})

export const knowledgeChunks = pgTable('knowledge_chunks', {
  userId: owner(),
  id: integer('id').generatedAlwaysAsIdentity(),
  documentId: text('document_id').notNull(),
  ordinal: integer('ordinal').notNull(),
  page: integer('page'),
  text: text('text').notNull(),
  embedding: vector('embedding').notNull()
})
