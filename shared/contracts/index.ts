/**
 * Contratos das operações — a fonte única da fronteira navegador ↔ servidor.
 *
 * Cada operação declara o schema Zod da entrada e da saída e atende em
 * `POST /api/rpc/<nome>`. Uploads, downloads e o streaming do chat têm rotas
 * próprias em `server/api`.
 */

import { z } from 'zod'
import {
  assessmentInputSchema,
  assessmentResultInputSchema,
  assessmentResultSchema,
  assessmentSchema,
  attachmentSchema,
  auditLogSchema,
  classificationLevelSchema,
  classificationRangeDraftSchema,
  classificationRangeWithColorSchema,
  rangeOriginSchema,
  rangeSourceSchema,
  resolvedClassificationRangeSchema,
  cognitiveFunctionInputSchema,
  cognitiveFunctionSchema,
  colorSchema,
  documentSchema,
  documentTemplateSchema,
  documentVersionSchema,
  hexColorSchema,
  idSchema,
  instrumentInputSchema,
  instrumentSchema,
  isoDateSchema,
  patientInputSchema,
  patientSchema,
  professionalProfileSchema,
  scoreTypeSchema,
  tiptapContentSchema,
  timestampSchema
} from './entities'
import { resultsOverviewSchema } from './results'
import {
  aiAuditSchema,
  aiConfigSchema,
  aiMessageSchema,
  aiModelInfoSchema,
  aiSkillInputSchema,
  aiSkillSchema,
  aiToolCallSchema,
  aiSessionSchema,
  modelIdSchema
} from './entities-ai'
import {
  knowledgeDocumentSchema,
  knowledgeImportResultSchema,
  knowledgeOverviewSchema
} from './entities-knowledge'
import { catalogDraftReviewSchema, catalogDraftSchema, catalogImportPlanSchema } from './catalog'
import {
  ACCOUNT_STATUSES,
  accountSchema,
  catalogTemplateSchema,
  managedUserSchema,
  ROLES
} from './account'
import {
  speakerNamesSchema,
  transcriptionDetailSchema,
  transcriptionSchema,
  transcriptSegmentSchema
} from './transcription'
import { DOCUMENT_STATUSES, DOCUMENT_TYPES } from '../labels'

export interface ChannelContract<
  I extends z.ZodTypeAny = z.ZodTypeAny,
  O extends z.ZodTypeAny = z.ZodTypeAny
> {
  readonly input: I
  readonly output: O
}

function channel<I extends z.ZodTypeAny, O extends z.ZodTypeAny>(
  input: I,
  output: O
): ChannelContract<I, O> {
  return { input, output }
}

const empty = z.void()
const ok = z.object({ ok: z.literal(true) })

/** Contagem de vínculos exibida no modal de impacto (§6.3). */
const impactSchema = z.object({
  label: z.string(),
  counts: z.array(z.object({ entity: z.string(), count: z.number().int() }))
})

const rangeIssueSchema = z.object({
  code: z.string(),
  message: z.string(),
  rangeIds: z.array(z.string())
})

/** Linha da grade de resultados: o resultado mais o que a UI precisa mostrar. */
const resultRowSchema = assessmentResultSchema.extend({
  instrumentName: z.string(),
  instrumentAcronym: z.string().nullable(),
  /** Função principal efetiva, já com a herança. */
  cognitiveFunctionId: idSchema.nullable(),
  cognitiveFunctionName: z.string().nullable(),
  secondaryFunctions: z.array(z.object({ id: idSchema, name: z.string() })),
  functionInherited: z.boolean()
})

const appStateSchema = z.object({
  appVersion: z.string(),
  account: accountSchema,
  aiEnabled: z.boolean(),
  /** Alimenta os primeiros passos da conta vazia. */
  setup: z.object({
    profile: z.boolean(),
    instruments: z.number().int(),
    patients: z.number().int(),
    assessments: z.number().int(),
    results: z.number().int(),
    aiKey: z.boolean()
  })
})

export const contracts = {
  // ─── config:* ──────────────────────────────────────────────────────────────
  'config:getAppState': channel(empty, appStateSchema),
  'config:getProfile': channel(empty, professionalProfileSchema),
  'config:saveProfile': channel(professionalProfileSchema, professionalProfileSchema),
  'config:listColors': channel(empty, z.array(colorSchema)),
  'config:saveColor': channel(
    z.object({
      id: idSchema.nullable(),
      name: z.string().trim().min(1).max(200),
      hex: hexColorSchema
    }),
    colorSchema
  ),
  'config:deleteColor': channel(z.object({ id: idSchema }), ok),
  'config:reorderColors': channel(z.object({ orderedIds: z.array(idSchema) }), ok),

  // ─── patients:* ────────────────────────────────────────────────────────────
  'patients:list': channel(
    z.object({
      query: z.string().max(200).default(''),
      includeArchived: z.boolean().default(false)
    }),
    z.array(
      patientSchema.extend({
        assessmentCount: z.number().int(),
        lastAssessmentDate: isoDateSchema.nullable()
      })
    )
  ),
  'patients:get': channel(z.object({ id: idSchema }), patientSchema),
  'patients:create': channel(z.object({ input: patientInputSchema }), patientSchema),
  'patients:update': channel(z.object({ id: idSchema, input: patientInputSchema }), patientSchema),
  'patients:setArchived': channel(z.object({ id: idSchema, archived: z.boolean() }), patientSchema),
  'patients:impact': channel(z.object({ id: idSchema }), impactSchema),
  /** Exclusão definitiva exige digitar o nome do paciente (§6.2). */
  'patients:delete': channel(z.object({ id: idSchema, confirmationName: z.string() }), ok),

  // ─── cognitiveFunctions:* ──────────────────────────────────────────────────
  'cognitiveFunctions:list': channel(empty, z.array(cognitiveFunctionSchema)),
  'cognitiveFunctions:create': channel(
    z.object({ input: cognitiveFunctionInputSchema }),
    cognitiveFunctionSchema
  ),
  'cognitiveFunctions:update': channel(
    z.object({ id: idSchema, input: cognitiveFunctionInputSchema }),
    cognitiveFunctionSchema
  ),
  'cognitiveFunctions:move': channel(
    z.object({ id: idSchema, parentId: idSchema.nullable(), order: z.number().int() }),
    ok
  ),
  'cognitiveFunctions:impact': channel(z.object({ id: idSchema }), impactSchema),
  'cognitiveFunctions:delete': channel(z.object({ id: idSchema }), ok),

  // ─── instruments:* ─────────────────────────────────────────────────────────
  'instruments:list': channel(empty, z.array(instrumentSchema)),
  'instruments:create': channel(z.object({ input: instrumentInputSchema }), instrumentSchema),
  'instruments:update': channel(
    z.object({ id: idSchema, input: instrumentInputSchema }),
    instrumentSchema
  ),
  'instruments:move': channel(
    z.object({ id: idSchema, parentId: idSchema.nullable(), order: z.number().int() }),
    ok
  ),
  'instruments:impact': channel(z.object({ id: idSchema }), impactSchema),
  'instruments:delete': channel(z.object({ id: idSchema }), ok),

  // ─── classifications:* ─────────────────────────────────────────────────────
  /**
   * Faixas que VALEM para o instrumento, com a herança já resolvida (§4.6), mais
   * a declaração de onde elas vêm. A origem viaja junto porque toda tela que
   * mostra faixa precisa dizer se está olhando para o cadastro do instrumento ou
   * para o do teste pai — e a aba de faixas ainda decide, por ela, se libera a
   * edição.
   */
  'classifications:list': channel(
    z.object({ instrumentId: idSchema, scoreType: scoreTypeSchema }),
    rangeSourceSchema
  ),
  /** Tipos de escore que classificam o instrumento — próprios ou herdados. */
  'classifications:listConfigured': channel(
    z.object({ instrumentId: idSchema }),
    z.array(scoreTypeSchema)
  ),
  /** Faixas de todos os tipos de vários instrumentos — a grade do teste completo. */
  'classifications:listForInstruments': channel(
    z.object({ instrumentIds: z.array(idSchema).max(500) }),
    z.array(resolvedClassificationRangeSchema)
  ),
  /**
   * Para de herdar: copia para o instrumento os conjuntos que ele vinha usando
   * do ancestral, e a partir daí editá-los não afeta mais ninguém.
   */
  'classifications:detach': channel(z.object({ instrumentId: idSchema }), rangeOriginSchema),
  /** Volta a herdar: descarta as faixas próprias e reacompanha o ancestral. */
  'classifications:reattach': channel(z.object({ instrumentId: idSchema }), rangeOriginSchema),
  /** Validação sem gravar, para a UI dar retorno enquanto o usuário digita. */
  'classifications:validate': channel(
    z.object({
      scoreType: scoreTypeSchema,
      ranges: z.array(classificationRangeDraftSchema)
    }),
    z.array(rangeIssueSchema)
  ),
  /** Substitui o conjunto inteiro do par instrumento+tipo e incrementa a versão. */
  'classifications:save': channel(
    z.object({
      instrumentId: idSchema,
      scoreType: scoreTypeSchema,
      ranges: z.array(classificationRangeDraftSchema)
    }),
    z.array(classificationRangeWithColorSchema)
  ),

  // ─── catalog:* ─────────────────────────────────────────────────────────────
  /** Confere o rascunho e diz o que a importação faria, sem gravar. */
  'catalog:reviewDraft': channel(z.object({ draft: catalogDraftSchema }), catalogDraftReviewSchema),
  'catalog:applyDraft': channel(z.object({ draft: catalogDraftSchema }), catalogImportPlanSchema),
  /** Cópia completa (subtestes e faixas), ao lado do original. */
  'instruments:duplicate': channel(z.object({ id: idSchema }), instrumentSchema),
  /** Teste, subtestes e faixas de uma vez só. */
  'instruments:createFull': channel(
    z.object({
      input: instrumentInputSchema,
      subtests: z.array(z.string().trim().min(1).max(200)).max(200),
      scoreType: scoreTypeSchema.nullable(),
      ranges: z.array(classificationRangeDraftSchema).max(200)
    }),
    instrumentSchema
  ),

  // ─── templates:* ───────────────────────────────────────────────────────────
  'templates:list': channel(empty, z.array(catalogTemplateSchema)),
  /** Abre o modelo como rascunho; a cópia é da pessoa e não acompanha o original. */
  'templates:open': channel(z.object({ id: idSchema }), catalogDraftSchema),

  // ─── admin:* ───────────────────────────────────────────────────────────────
  'admin:listUsers': channel(empty, z.array(managedUserSchema)),
  'admin:setStatus': channel(z.object({ id: idSchema, status: z.enum(ACCOUNT_STATUSES) }), ok),
  'admin:setRole': channel(z.object({ id: idSchema, role: z.enum(ROLES) }), ok),
  /** A senha provisória aparece uma única vez e exige troca no próximo acesso. */
  'admin:resetPassword': channel(z.object({ id: idSchema }), z.object({ password: z.string() })),
  'admin:deleteUser': channel(z.object({ id: idSchema, confirmationEmail: z.string() }), ok),
  'admin:getSettings': channel(empty, z.object({ registrationOpen: z.boolean() })),
  'admin:saveSettings': channel(
    z.object({ registrationOpen: z.boolean() }),
    z.object({ registrationOpen: z.boolean() })
  ),
  'admin:listLog': channel(
    empty,
    z.array(
      z.object({
        id: idSchema,
        timestamp: timestampSchema,
        actorName: z.string(),
        summary: z.string()
      })
    )
  ),
  /** Publica o catálogo do próprio admin como modelo (ou atualiza um existente). */
  'admin:publishTemplate': channel(
    z.object({
      id: idSchema.nullable(),
      name: z.string().trim().min(1).max(200),
      description: z.string().trim().max(2000),
      /** Raízes que entram; vazio publica tudo. */
      instrumentIds: z.array(idSchema).max(5000)
    }),
    catalogTemplateSchema
  ),
  'admin:deleteTemplate': channel(z.object({ id: idSchema }), ok),

  // ─── transcriptions:* ──────────────────────────────────────────────────────
  'transcriptions:list': channel(
    z.object({ patientId: idSchema, assessmentId: idSchema.nullable().default(null) }),
    z.array(transcriptionSchema)
  ),
  'transcriptions:get': channel(z.object({ id: idSchema }), transcriptionDetailSchema),
  'transcriptions:update': channel(
    z.object({
      id: idSchema,
      title: z.string().trim().min(1).max(200),
      segments: z.array(transcriptSegmentSchema).max(20_000),
      speakers: speakerNamesSchema
    }),
    transcriptionDetailSchema
  ),
  'transcriptions:retry': channel(z.object({ id: idSchema }), transcriptionSchema),
  'transcriptions:delete': channel(z.object({ id: idSchema }), ok),
  'transcriptions:createDocument': channel(z.object({ id: idSchema }), documentSchema),

  // ─── desktop:* ─────────────────────────────────────────────────────────────
  /** Grava a importação conferida na prévia (`POST /api/desktop`). */
  'desktop:apply': channel(
    z.object({ token: z.string().min(1).max(80) }),
    z.object({
      patients: z.number().int(),
      files: z.number().int(),
      missingFiles: z.number().int()
    })
  ),
  // ─── assessments:* ─────────────────────────────────────────────────────────
  'assessments:listByPatient': channel(
    z.object({ patientId: idSchema, includeArchived: z.boolean().default(false) }),
    z.array(assessmentSchema.extend({ resultCount: z.number().int() }))
  ),
  'assessments:get': channel(z.object({ id: idSchema }), assessmentSchema),
  'assessments:create': channel(z.object({ input: assessmentInputSchema }), assessmentSchema),
  'assessments:update': channel(
    z.object({ id: idSchema, input: assessmentInputSchema }),
    assessmentSchema
  ),
  'assessments:setArchived': channel(
    z.object({ id: idSchema, archived: z.boolean() }),
    assessmentSchema
  ),
  'assessments:impact': channel(z.object({ id: idSchema }), impactSchema),
  'assessments:delete': channel(z.object({ id: idSchema }), ok),

  // ─── results:* ─────────────────────────────────────────────────────────────
  'results:listByAssessment': channel(
    z.object({ assessmentId: idSchema }),
    z.array(resultRowSchema)
  ),
  'results:save': channel(
    z.object({ id: idSchema.nullable(), input: assessmentResultInputSchema }),
    resultRowSchema
  ),
  /** Lançamento de um teste completo: grava todos os itens numa transação só. */
  'results:saveMany': channel(
    z.object({
      assessmentId: idSchema,
      items: z
        .array(z.object({ id: idSchema.nullable(), input: assessmentResultInputSchema }))
        .min(1)
        .max(500)
    }),
    z.array(resultRowSchema)
  ),
  'results:delete': channel(z.object({ id: idSchema }), ok),
  /**
   * Panorama da avaliação: por função cognitiva e por teste, já agregado.
   *
   * Uma chamada só, e não o cliente montando a agregação a partir de
   * `results:listByAssessment`: o PDF precisa exatamente do mesmo recorte, e
   * duas montagens em paralelo é como a tela e o laudo passam a discordar.
   */
  'results:overview': channel(
    z.object({
      assessmentId: idSchema,
      /** Outras avaliações do mesmo paciente, para comparar e ver evolução. */
      comparisonAssessmentIds: z.array(idSchema).max(6).default([])
    }),
    resultsOverviewSchema
  ),
  /** Reprocessa classificações desta avaliação — ação explícita, ADR-004. */
  'results:reprocess': channel(
    z.object({ assessmentId: idSchema }),
    z.object({
      updated: z.number().int(),
      unchanged: z.number().int(),
      unresolved: z.number().int()
    })
  ),
  /** Prévia do reprocessamento: o que mudaria, antes de confirmar. */
  'results:reprocessPreview': channel(
    z.object({ assessmentId: idSchema }),
    z.array(
      z.object({
        resultId: idSchema,
        instrumentName: z.string(),
        from: z.string().nullable(),
        to: z.string().nullable(),
        /**
         * O nível também entra na prévia: dar nível a uma faixa que já existia
         * não muda o nome da classificação, então sem isto a mudança que
         * recolore o panorama por função apareceria como "nada mudou".
         */
        fromLevel: classificationLevelSchema.nullable(),
        toLevel: classificationLevelSchema.nullable()
      })
    )
  ),

  // ─── reports:* ─────────────────────────────────────────────────────────────
  // ─── attachments:* ─────────────────────────────────────────────────────────
  'attachments:list': channel(
    z.object({
      patientId: idSchema,
      assessmentId: idSchema.nullable().default(null),
      includeArchived: z.boolean().default(false)
    }),
    z.array(attachmentSchema)
  ),
  'attachments:update': channel(
    z.object({
      id: idSchema,
      description: z.string().max(20_000).nullable(),
      tags: z.array(z.string().trim().min(1).max(60)).max(30),
      assessmentId: idSchema.nullable()
    }),
    attachmentSchema
  ),
  'attachments:setArchived': channel(
    z.object({ id: idSchema, archived: z.boolean() }),
    attachmentSchema
  ),
  'attachments:delete': channel(z.object({ id: idSchema }), ok),
  'attachments:quota': channel(
    empty,
    z.object({ totalBytes: z.number().int(), warnAboveBytes: z.number().int() })
  ),

  // ─── documents:* ───────────────────────────────────────────────────────────
  'documents:list': channel(
    z.object({ patientId: idSchema, assessmentId: idSchema.nullable().default(null) }),
    z.array(documentSchema.omit({ contentJson: true }))
  ),
  'documents:get': channel(z.object({ id: idSchema }), documentSchema),
  'documents:create': channel(
    z.object({
      patientId: idSchema,
      assessmentId: idSchema.nullable(),
      type: z.enum(DOCUMENT_TYPES),
      title: z.string().trim().min(1).max(200),
      templateId: idSchema.nullable()
    }),
    documentSchema
  ),
  'documents:saveContent': channel(
    z.object({ id: idSchema, contentJson: tiptapContentSchema }),
    z.object({ updatedAt: timestampSchema, versionCreated: z.boolean() })
  ),
  'documents:updateMeta': channel(
    z.object({
      id: idSchema,
      title: z.string().trim().min(1).max(200),
      type: z.enum(DOCUMENT_TYPES),
      assessmentId: idSchema.nullable()
    }),
    documentSchema
  ),
  'documents:setStatus': channel(
    z.object({ id: idSchema, status: z.enum(DOCUMENT_STATUSES) }),
    documentSchema
  ),
  /** Revisão explícita de documento assistido por IA, exigida antes de finalizar (§10.9). */
  'documents:markReviewed': channel(z.object({ id: idSchema }), documentSchema),
  'documents:listVersions': channel(
    z.object({ documentId: idSchema }),
    z.array(documentVersionSchema.omit({ contentJson: true }))
  ),
  'documents:getVersion': channel(z.object({ versionId: idSchema }), documentVersionSchema),
  'documents:restoreVersion': channel(
    z.object({ documentId: idSchema, versionId: idSchema }),
    documentSchema
  ),
  'documents:delete': channel(z.object({ id: idSchema }), ok),
  'documents:listTemplates': channel(empty, z.array(documentTemplateSchema)),
  'documents:saveTemplate': channel(
    z.object({
      id: idSchema.nullable(),
      type: z.enum(DOCUMENT_TYPES),
      name: z.string().trim().min(1).max(200),
      contentJson: tiptapContentSchema
    }),
    documentTemplateSchema
  ),
  'documents:deleteTemplate': channel(z.object({ id: idSchema }), ok),
  /** Dados do nó `bloco-resultados`, lidos no momento da renderização (§9.2). */
  'documents:resultsBlock': channel(
    z.object({
      assessmentId: idSchema,
      cognitiveFunctionId: idSchema.nullable().default(null)
    }),
    z.object({
      assessmentDate: isoDateSchema,
      rows: z.array(
        z.object({
          instrumentPath: z.string(),
          cognitiveFunctionName: z.string().nullable(),
          secondaryFunctionNames: z.array(z.string()),
          scoreTypeLabel: z.string(),
          value: z.number().nullable(),
          statusLabel: z.string(),
          classificationName: z.string().nullable(),
          colorHex: hexColorSchema.nullable()
        })
      )
    })
  ),
  /** Série por função cognitiva para o nó `bloco-grafico`. */
  'documents:profileChart': channel(
    z.object({ assessmentId: idSchema }),
    z.object({
      points: z.array(
        z.object({
          cognitiveFunctionName: z.string(),
          /** Percentil normalizado 0–100, para pôr tipos de escore diferentes na mesma escala. */
          normalized: z.number(),
          sampleCount: z.number().int()
        })
      )
    })
  ),

  // ─── maintenance:* ─────────────────────────────────────────────────────────
  'maintenance:scanFiles': channel(
    empty,
    z.object({
      orphanBlobs: z.array(z.object({ relativePath: z.string(), sizeBytes: z.number().int() })),
      brokenReferences: z.array(
        z.object({ attachmentId: idSchema, originalName: z.string(), sha256: z.string() })
      )
    })
  ),
  'maintenance:cleanupFiles': channel(
    z.object({ deleteOrphanBlobs: z.boolean(), removeBrokenReferences: z.boolean() }),
    z.object({ blobsDeleted: z.number().int(), referencesRemoved: z.number().int() })
  ),
  'maintenance:listAudit': channel(
    z.object({ limit: z.number().int().min(1).max(500).default(200) }),
    z.array(auditLogSchema)
  ),

  // ─── ai:* ──────────────────────────────────────────────────────────────────
  'ai:getConfig': channel(empty, aiConfigSchema),
  'ai:setEnabled': channel(z.object({ enabled: z.boolean() }), aiConfigSchema),
  /** Modelos da Gateway que servem ao app, para conversa ou transcrição. */
  'ai:listModels': channel(
    z.object({ kind: z.enum(['chat', 'transcription']) }),
    z.array(aiModelInfoSchema)
  ),
  'ai:setModel': channel(z.object({ model: modelIdSchema }), aiConfigSchema),
  'ai:setTranscriptionModel': channel(z.object({ model: modelIdSchema }), aiConfigSchema),
  /** Desligar a pseudonimização exige confirmação e vira registro (§10.3). */
  'ai:setPseudonymize': channel(
    z.object({ enabled: z.boolean(), confirmed: z.boolean() }),
    aiConfigSchema
  ),
  'ai:setBudget': channel(
    z.object({ monthlyTokenBudget: z.number().int().min(0) }),
    aiConfigSchema
  ),
  /** A chave sobe uma vez e nunca volta: o navegador só recebe `keyHint`. */
  'ai:saveKey': channel(z.object({ key: z.string().trim().min(1).max(500) }), aiConfigSchema),
  'ai:testKey': channel(
    z.object({ key: z.string().trim().min(1).max(500) }),
    z.object({ ok: z.boolean(), message: z.string() })
  ),
  'ai:clearKey': channel(empty, aiConfigSchema),
  'ai:getConsent': channel(
    z.object({ patientId: idSchema.nullable() }),
    z.object({
      moduleGranted: z.boolean(),
      patientGranted: z.boolean(),
      textVersion: z.string()
    })
  ),
  'ai:grantConsent': channel(
    z.object({ scope: z.enum(['module', 'patient']), patientId: idSchema.nullable() }),
    ok
  ),
  'ai:listSessions': channel(z.object({ patientId: idSchema }), z.array(aiSessionSchema)),
  'ai:createSession': channel(
    z.object({ patientId: idSchema, title: z.string().trim().max(200) }),
    aiSessionSchema
  ),
  'ai:renameSession': channel(
    z.object({ sessionId: idSchema, title: z.string().trim().min(1).max(200) }),
    aiSessionSchema
  ),
  /** Modelo só desta conversa; o padrão da conta não muda. */
  'ai:setSessionModel': channel(
    z.object({ sessionId: idSchema, model: modelIdSchema }),
    aiSessionSchema
  ),
  /** Transforma uma resposta do assistente em rascunho de documento. */
  'ai:messageToDocument': channel(
    z.object({ messageId: idSchema, assessmentId: idSchema.nullable() }),
    documentSchema
  ),
  'ai:deleteSession': channel(z.object({ sessionId: idSchema }), ok),
  'ai:listMessages': channel(z.object({ sessionId: idSchema }), z.array(aiMessageSchema)),
  /** Tools usadas em cada turno, para o histórico recolhível da conversa. */
  'ai:listToolCalls': channel(z.object({ sessionId: idSchema }), z.array(aiToolCallSchema)),
  'ai:cancel': channel(z.object({ requestId: z.string().min(1).max(80) }), ok),
  'ai:confirmToolCall': channel(
    z.object({
      confirmationId: z.string().min(1).max(80),
      approved: z.boolean(),
      /**
       * Índices dos blocos aceitos, quando a confirmação traz um diff (§10.6),
       * ou das linhas aceitas, quando traz uma tabela de resultados.
       * `null` significa "aplicar a proposta inteira" — o caso das tools que não
       * produzem diff, como a criação de rascunho.
       */
      acceptedBlocks: z.array(z.number().int()).nullable().default(null)
    }),
    ok
  ),
  'ai:listAudit': channel(
    z.object({ limit: z.number().int().min(1).max(500).default(200) }),
    z.array(aiAuditSchema)
  ),

  // Skills são globais e funcionam com o módulo desligado: são só texto local.
  'ai:listSkills': channel(empty, z.array(aiSkillSchema)),
  /** Cria (sem `id`) ou atualiza (com `id`). Nome duplicado volta como `conflict`. */
  'ai:saveSkill': channel(aiSkillInputSchema.extend({ id: idSchema.optional() }), aiSkillSchema),
  'ai:deleteSkill': channel(z.object({ id: idSchema }), ok),
  'ai:setSkillEnabled': channel(z.object({ id: idSchema, enabled: z.boolean() }), aiSkillSchema),

  // Base de referências do assistente (RAG local). Global, sem paciente; o
  // arquivo é escolhido pelo diálogo nativo, então nenhum caminho trafega aqui.
  'knowledge:overview': channel(empty, knowledgeOverviewSchema),
  'knowledge:rename': channel(
    z.object({ id: idSchema, title: z.string().trim().min(1).max(200) }),
    knowledgeDocumentSchema
  ),
  'knowledge:reindex': channel(z.object({ id: idSchema }), knowledgeDocumentSchema),
  'knowledge:delete': channel(z.object({ id: idSchema }), ok)
} as const satisfies Record<string, ChannelContract>

export type Contracts = typeof contracts
export type ChannelName = keyof Contracts

export type ChannelInput<C extends ChannelName> = z.input<Contracts[C]['input']>
export type ChannelOutput<C extends ChannelName> = z.output<Contracts[C]['output']>

export const CHANNEL_NAMES = Object.keys(contracts) as ChannelName[]

// ─── Envelope de resultado ───────────────────────────────────────────────────

export interface IpcError {
  readonly code: IpcErrorCode
  readonly message: string
  /** Detalhes estruturados — hoje, os problemas de validação Zod. */
  readonly details?: unknown
}

export type IpcErrorCode = 'validation' | 'not_found' | 'conflict' | 'forbidden' | 'io' | 'internal'

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcError }
